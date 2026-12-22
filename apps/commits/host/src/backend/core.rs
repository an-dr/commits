//! Standalone Commits product core running natively on Rust worker threads.
//!
//! All slow operations (Git queries, Git mutations, repository scans, health
//! checks, submodule discovery, GitHub device flow, external tool launches) run
//! off the frame thread and deliver their results through an `mpsc` channel
//! drained on every engine tick.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread;

use bones_kernel::ai::Workspace;
use bones_kernel::logging::Logger;
use bones_messages::install::{Action as InstallAction, Outcome as InstallOutcome};
use bones_messages::os::Action as OsAction;
use commits_git::GitRunner;
use commits_os::{PromptPoller, ToolBlob, ToolRun};
use commits_watcher::{RepoWatcher, WatchEvent, WatchKind};
use serde_json::{json, Value};

use crate::commits_repo::CommitsRepoStore;
use crate::installation;
use crate::launch::{LaunchData, LaunchOutcome};
use crate::settings::SettingsStore;
use crate::sources::SourcesReader;

use super::agent_report::{self, AgentReports};
use commits_core::git_parsers::{parse_submodule_entries, SubmoduleView};
use super::graph_backend::{GitGraphBackend, MAX_LOADED_COMMITS};
use super::gravatar::gravatar_url;
use super::health::{read_health, RepositoryHealth};
use super::in_progress::{read_in_progress, InProgressState};
use super::repo_manager::{normalize_key, RepositoryManager};
use super::settings_doc::{
    default_settings, navigation_max_commits, parse_settings, validate_settings,
};
use super::skill_updates;
use super::state::StateStore;
use super::working_tree_actions::run_action;

const COMMITS_REPO_URL: &str = "https://github.com/an-dr/commits.git";

/// Outbound bones bus requests emitted by `CommitsCore` for `CommitsModule` to publish.
#[derive(Debug, Clone)]
pub enum BusCommand {
    Os {
        request_id: u32,
        action: OsAction,
        value: String,
    },
    Install {
        request_id: u32,
        action: InstallAction,
    },
    /// One operation of the bones ai module, as JSON.
    Ai { request_id: u32, request: String },
}

enum PendingOsKind {
    PickFolder,
    CopyToClipboard { kind: String },
    OpenExternalUrl,
    RevealCommitsRepo,
    RevealInstallation,
    FetchAvatar { email: String },
}

enum PendingAiKind {
    /// Asked by the page, under its own id.
    Page {
        request_id: u64,
    },
    /// What this version finds of the skills an earlier one installed.
    InspectInstalled,
    UpdateInstalled,
}

enum PendingInstallKind {
    Check,
    Stage,
    Install { register: bool },
    LastApplied,
    RegisterAfterInstall { fresh: bool },
    Register,
    Unregister,
}

#[derive(Debug, Clone)]
struct NavigationTarget {
    commit: Option<String>,
    branch: Option<String>,
    show: Option<String>,
}

enum CoreEvent {
    PageMessage(Value),
    AgentReport {
        repo: String,
        report: Value,
    },
    Health {
        generation: u64,
        health: RepositoryHealth,
    },
    FullDiff {
        sequence: u64,
        response: Value,
    },
    InProgress {
        request: u64,
        repo: String,
        state: Option<InProgressState>,
    },
    Comparison {
        sequence: u64,
        response: Value,
    },
    CommitsLoaded {
        response: Value,
    },
    ActionCompleted {
        repo: String,
        response: Value,
    },
    SubmodulesScanned {
        root: String,
        entries: Vec<SubmoduleView>,
    },
    SubmoduleUpdated {
        root: String,
        status: Option<String>,
    },
    FolderOpened {
        paths: Vec<String>,
        error: Option<String>,
    },
    CommitsRepoCloned {
        ok: bool,
        error: String,
    },
    Watch(WatchEvent),
    NavigationResolved {
        generation: u64,
        hash: Option<String>,
        label: String,
        is_branch: bool,
    },
}

pub struct CommitsCore {
    runner: GitRunner,
    graph: Arc<GitGraphBackend>,
    watcher: RepoWatcher,
    settings_store: SettingsStore,
    state_store: StateStore,
    commits_repo: CommitsRepoStore,
    sources_reader: SourcesReader,
    repos: RepositoryManager,
    prompts: PromptPoller,
    logger: Logger,

    settings: Value,
    settings_error: String,
    current_repository: Option<String>,
    watched_repository: Option<String>,
    watch_request_id: u32,
    latest_health: Option<RepositoryHealth>,
    health_generation: u64,
    in_progress_request: u64,

    submodules: HashMap<String, Vec<SubmoduleView>>,
    requested_submodule_roots: HashSet<String>,
    scanning_submodule_roots: HashSet<String>,
    rescan_submodule_roots: HashSet<String>,

    cloning_commits_repo: bool,

    // Installation / update state
    update_available_version: Option<String>,
    staging_update: bool,
    install_status: String,
    install_registration: String,
    app_version: String,

    // Sequencing & launch coordination
    full_diff_seq: Arc<AtomicU64>,
    comparison_seq: Arc<AtomicU64>,
    nav_generation: u64,
    startup_launch: Option<LaunchData>,
    last_launch_sequence: Option<u32>,
    pending_navigation: Option<NavigationTarget>,
    session_appearance: Option<LaunchData>,
    bootstrapped: bool,

    next_bus_id: u32,
    pending_os: HashMap<u32, PendingOsKind>,
    pending_install: HashMap<u32, PendingInstallKind>,
    pending_ai: HashMap<u32, PendingAiKind>,
    /// The repository whose agents the ai module follows: the open one.
    ai_workspace: Workspace,
    agent_reports: AgentReports,
    /// As last read in the current repository.
    agent_report: Value,

    tx: Sender<CoreEvent>,
    rx: Receiver<CoreEvent>,
    outbound_page: Vec<String>,
    outbound_bus: Vec<BusCommand>,
}

impl CommitsCore {
    pub fn new(
        runner: GitRunner,
        watcher: RepoWatcher,
        state_dir: std::path::PathBuf,
        startup_launch: LaunchData,
        ai_workspace: Workspace,
        logger: Logger,
    ) -> Self {
        let (tx, rx) = mpsc::channel();
        let report_tx = tx.clone();
        let agent_reports = AgentReports::new(move |repo, report| {
            let repo = repo.to_string_lossy().into_owned();
            let _ = report_tx.send(CoreEvent::AgentReport { repo, report });
        });
        let graph = Arc::new(GitGraphBackend::new(runner.clone()));
        Self {
            runner,
            graph,
            watcher,
            settings_store: SettingsStore::default(),
            state_store: StateStore::open(state_dir),
            commits_repo: CommitsRepoStore::default(),
            sources_reader: SourcesReader::default(),
            repos: RepositoryManager::default(),
            prompts: PromptPoller::default(),
            logger,
            settings: default_settings(),
            settings_error: String::new(),
            current_repository: None,
            watched_repository: None,
            watch_request_id: 0,
            latest_health: None,
            health_generation: 0,
            in_progress_request: 0,
            submodules: HashMap::new(),
            requested_submodule_roots: HashSet::new(),
            scanning_submodule_roots: HashSet::new(),
            rescan_submodule_roots: HashSet::new(),
            cloning_commits_repo: false,
            update_available_version: None,
            staging_update: false,
            install_status: String::from("hidden"),
            install_registration: String::from("unregistered"),
            app_version: String::from(env!("CARGO_PKG_VERSION")),
            full_diff_seq: Arc::new(AtomicU64::new(0)),
            comparison_seq: Arc::new(AtomicU64::new(0)),
            nav_generation: 0,
            startup_launch: Some(startup_launch),
            last_launch_sequence: None,
            pending_navigation: None,
            session_appearance: None,
            bootstrapped: false,
            next_bus_id: 1,
            pending_os: HashMap::new(),
            pending_install: HashMap::new(),
            pending_ai: HashMap::new(),
            ai_workspace,
            agent_reports,
            agent_report: agent_report::none(),
            tx,
            rx,
            outbound_page: Vec::new(),
            outbound_bus: Vec::new(),
        }
    }

    fn ensure_bootstrapped(&mut self) {
        if self.bootstrapped {
            return;
        }
        self.bootstrapped = true;

        match self.settings_store.load() {
            Ok(bytes) => {
                self.settings = parse_settings(&bytes);
                self.settings_error.clear();
            }
            Err(error) => {
                self.settings = default_settings();
                self.settings_error = error;
            }
        }

        // Initialize installation status and check for updates.
        let status = installation::status();
        self.app_version = status.version.to_string();
        self.set_registered(status.registered);
        if status.installed {
            self.install_status = String::from("done");
            // Skills are part of the installation, so its update is theirs.
            self.queue_ai(
                skill_updates::INSPECT.into(),
                PendingAiKind::InspectInstalled,
            );
        } else {
            self.install_status = String::from("ready");
        }
        self.send_install_status("");
        self.queue_install(InstallAction::Check, PendingInstallKind::Check);
        self.queue_install(InstallAction::LastApplied, PendingInstallKind::LastApplied);

        // Apply startup launch or restore last active repository.
        if let Some(launch) = self.startup_launch.take() {
            self.apply_launch(launch, true);
        }
        if self.current_repository.is_none() {
            let last = self.state_store.state().last_active_repository.clone();
            if !last.is_empty() && Path::new(&last).is_dir() {
                self.repos.add_external(&last);
                self.select_repository(&last, false);
            }
        }
    }

    pub fn receive_launch(&mut self, launch: LaunchData) {
        self.ensure_bootstrapped();
        self.apply_launch(launch, false);
    }

    fn apply_launch(&mut self, launch: LaunchData, is_startup: bool) {
        if self.last_launch_sequence == Some(launch.sequence) {
            return;
        }
        self.last_launch_sequence = Some(launch.sequence);

        if launch.has_session_appearance() {
            self.session_appearance = Some(launch.clone());
            if !is_startup {
                self.send_page(launch.session_appearance_message());
            }
        }

        let nav = if launch.commit.is_some() || launch.branch.is_some() || launch.show.is_some() {
            Some(NavigationTarget {
                commit: launch.commit.clone(),
                branch: launch.branch.clone(),
                show: launch.show.clone(),
            })
        } else {
            None
        };

        match launch.outcome {
            LaunchOutcome::Repositories(paths) => {
                if !paths.is_empty() {
                    self.repos.replace_external(&paths);
                    let first = paths[0].clone();
                    self.select_repository(&first, true);
                    self.pending_navigation = nav;
                    if !is_startup {
                        self.send_repos();
                    }
                }
            }
            LaunchOutcome::Rejected(reason) => {
                if !is_startup {
                    self.send_page(json!({
                        "command": "standaloneNotice",
                        "message": reason,
                    }));
                } else {
                    self.send_page(json!({
                        "command": "standaloneRepositoryRequired",
                        "recent": self.state_store.state().recent_repositories,
                        "lastActive": self.state_store.state().last_active_repository,
                        "error": reason,
                    }));
                }
            }
            LaunchOutcome::None => {
                if let Some(target) = nav {
                    if is_startup {
                        self.pending_navigation = Some(target);
                    } else {
                        self.execute_navigation(target);
                    }
                }
            }
        }
    }

    pub fn receive_page_json(&mut self, raw: &str) {
        self.ensure_bootstrapped();
        let Ok(message) = serde_json::from_str::<Value>(raw) else {
            return;
        };
        let Some(command) = message.get("command").and_then(Value::as_str) else {
            return;
        };

        match command {
            "standaloneReady" => {
                self.send_page(json!({
                    "command": "standaloneSettings",
                    "settings": self.settings,
                    "error": self.settings_error,
                }));
            }
            "agentProgress" => self.send_agent_report(),
            "agentInstructions" => {
                let action = message
                    .get("action")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let status = match self.current_repository.clone() {
                    Some(repo) => {
                        let root = Path::new(&repo);
                        match agent_report::apply_instructions(root, action) {
                            Ok(()) => {
                                self.agent_report = agent_report::read(root);
                                self.send_agent_report();
                                None
                            }
                            Err(error) => Some(error),
                        }
                    }
                    None => Some("No repository is open.".into()),
                };
                self.send_page(json!({
                    "command": "agentInstructions",
                    "status": status,
                }));
            }
            "standaloneViewReady" => {
                self.refresh_health();
                self.send_sources();
                if let Some(ref appearance) = self.session_appearance {
                    self.send_page(appearance.session_appearance_message());
                }
                self.send_recent_repositories();
                if self.repos.all().is_empty() {
                    self.send_repository_required("");
                } else {
                    self.send_repos();
                }
                self.send_commits_repo_status("");
                self.send_install_status("");
            }
            "standaloneFocus" => {
                self.refresh_health();
                self.send_sources();
            }
            "standaloneSources" => {
                self.send_sources();
            }
            "standaloneHealthNavigate" => {
                if let Some(ref health) = self.latest_health {
                    let target = match health.verdict.id {
                        "dirty" => Some(NavigationTarget {
                            commit: None,
                            branch: None,
                            show: Some("changes".into()),
                        }),
                        "conflicted" | "in-progress" => Some(NavigationTarget {
                            commit: None,
                            branch: None,
                            show: Some("conflicts".into()),
                        }),
                        "detached" => health.head.clone().map(|h| NavigationTarget {
                            commit: Some(h),
                            branch: None,
                            show: None,
                        }),
                        "diverged" | "behind" | "ahead" | "unpublished" => {
                            health.branch.clone().map(|b| NavigationTarget {
                                commit: None,
                                branch: Some(b),
                                show: None,
                            })
                        }
                        _ => None,
                    };
                    if let Some(target) = target {
                        self.execute_navigation(target);
                    }
                }
            }
            "standaloneSaveSettings" => {
                let request_id = message
                    .get("requestId")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                let candidate = message.get("settings").cloned().unwrap_or(Value::Null);
                let validated = validate_settings(&candidate);
                let serialized = format!(
                    "{}\n",
                    serde_json::to_string_pretty(&validated).unwrap_or_default()
                );
                match self.settings_store.save(serialized.as_bytes()) {
                    Ok(()) => {
                        self.settings = validated.clone();
                        self.settings_error.clear();
                        self.send_page(json!({
                            "command": "standaloneSettingsSaved",
                            "requestId": request_id,
                            "settings": validated,
                            "error": "",
                        }));
                    }
                    Err(error) => {
                        self.send_page(json!({
                            "command": "standaloneSettingsSaved",
                            "requestId": request_id,
                            "settings": self.settings,
                            "error": error,
                        }));
                    }
                }
            }
            "standaloneChooseRepository" => {
                self.queue_os(
                    OsAction::PickFolder,
                    String::from("Open Git Repository"),
                    PendingOsKind::PickFolder,
                );
            }
            "standaloneOpenRepository" => {
                if let Some(path) = message.get("path").and_then(Value::as_str) {
                    self.open_folder(path.to_string());
                }
            }
            "standaloneCloneCommitsRepo" => {
                self.clone_commits_repo();
            }
            "standaloneOpenCommitsRepo" => {
                if let Ok(status) = self.commits_repo.status() {
                    if status.exists {
                        self.open_folder(status.path);
                    }
                }
            }
            "standaloneOpenCommitsRepoFolder" => {
                if let Ok(status) = self.commits_repo.status() {
                    if status.exists {
                        self.queue_os(
                            OsAction::OpenDirectory,
                            status.path,
                            PendingOsKind::RevealCommitsRepo,
                        );
                    }
                }
            }
            "standaloneStartUpdate" => {
                if self.update_available_version.is_some() && !self.staging_update {
                    self.staging_update = true;
                    let version = self.update_available_version.clone().unwrap_or_default();
                    self.send_page(json!({
                        "command": "standaloneUpdateStatus",
                        "available": true,
                        "version": version,
                        "ready": false,
                        "message": "Downloading update…",
                    }));
                    self.queue_install(InstallAction::Stage, PendingInstallKind::Stage);
                }
            }
            "standaloneInstall" => {
                if self.install_status == "ready" {
                    let register = message
                        .get("register")
                        .and_then(Value::as_bool)
                        .unwrap_or(true);
                    self.send_install_status("Installing…");
                    self.queue_install(
                        InstallAction::Install,
                        PendingInstallKind::Install { register },
                    );
                }
            }
            "standaloneAi" => {
                if let (Some(request_id), Some(request)) = (
                    message.get("requestId").and_then(Value::as_u64),
                    message.get("request"),
                ) {
                    self.queue_ai(request.to_string(), PendingAiKind::Page { request_id });
                }
            }
            "standaloneRevealInstallation" => {
                if let Some(folder) = installation::folder().filter(|folder| folder.is_dir()) {
                    self.queue_os(
                        OsAction::OpenDirectory,
                        folder.display().to_string(),
                        PendingOsKind::RevealInstallation,
                    );
                }
            }
            "standaloneRegister" => {
                if self.install_registration == "unregistered" {
                    self.send_install_status("Registering…");
                    self.queue_install(InstallAction::Register, PendingInstallKind::Register);
                }
            }
            "standaloneUnregister" => {
                if self.install_registration == "registered" {
                    self.send_install_status("Unregistering…");
                    self.queue_install(InstallAction::Unregister, PendingInstallKind::Unregister);
                }
            }
            "credentialResponse" => {
                if let (Some(id), Some(value)) = (
                    message.get("id").and_then(Value::as_str),
                    message.get("value").and_then(Value::as_str),
                ) {
                    let _ = self.prompts.reply(id, value);
                }
            }
            "githubSignIn" => {
                if let Some(id) = message.get("id").and_then(Value::as_str) {
                    self.start_github_sign_in(id.to_string());
                }
            }
            "loadRepos" => {
                self.send_repos();
            }
            "selectRepo" => {
                if let Some(repo) = message.get("repo").and_then(Value::as_str) {
                    self.select_repository(repo, true);
                }
            }
            "saveRepoState" => {}
            "loadBranches" => {
                let show_remote = message
                    .get("showRemoteBranches")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let hard = message
                    .get("hard")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let Some(repo) = self.current_repository.clone() else {
                    self.send_page(json!({
                        "command": "loadBranches",
                        "branches": [],
                        "head": null,
                        "hard": hard,
                        "isRepo": false,
                    }));
                    return;
                };
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_branches(&repo, show_remote, hard);
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "loadCommits" => {
                if let Some(repo) = message.get("repo").and_then(Value::as_str) {
                    if !repo.is_empty() {
                        self.select_repository(repo, false);
                    }
                }
                let hard = message
                    .get("hard")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let Some(repo) = self.current_repository.clone() else {
                    self.send_page(json!({
                        "command": "loadCommits",
                        "commits": [],
                        "head": null,
                        "moreCommitsAvailable": false,
                        "hard": hard,
                    }));
                    return;
                };
                let branch_name = message
                    .get("branchName")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let branches: Option<Vec<String>> = message
                    .get("branches")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect()
                    });
                let max_commits = message
                    .get("maxCommits")
                    .and_then(Value::as_u64)
                    .unwrap_or(300) as usize;
                let show_remote = message
                    .get("showRemoteBranches")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);

                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_commits(
                        &repo,
                        &branch_name,
                        branches.as_deref(),
                        max_commits,
                        show_remote,
                        hard,
                    );
                    let _ = tx.send(CoreEvent::CommitsLoaded { response });
                });
            }
            "commitStats" => {
                let Some(repo) = message.get("repo").and_then(Value::as_str).map(str::to_string) else {
                    return;
                };
                let request_id = message["requestId"].clone();
                let hashes = message["hashes"].clone();
                let download = message["download"].as_bool().unwrap_or(false);
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let hashes: Vec<&str> =
                        hashes.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
                    let response = graph.load_commit_stats(&repo, &request_id, &hashes, download);
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "remoteTags" => {
                let Some(repo) = message.get("repo").and_then(Value::as_str).map(str::to_string) else {
                    return;
                };
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let _ = tx.send(CoreEvent::PageMessage(graph.load_remote_tags(&repo)));
                });
            }
            "commitDetails" => {
                let (Some(repo), Some(hash)) = (
                    self.current_repository.clone(),
                    message.get("commitHash").and_then(Value::as_str),
                ) else {
                    return;
                };
                let hash = hash.to_string();
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_commit_details(&repo, &hash);
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "commitFileStats" => {
                let (Some(repo), Some(hash)) = (
                    self.current_repository.clone(),
                    message.get("commitHash").and_then(Value::as_str),
                ) else {
                    return;
                };
                let hash = hash.to_string();
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_commit_file_stats(&repo, &hash);
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "workingTreeChanges" => {
                let repo = self.current_repository.clone().unwrap_or_default();
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_working_tree_changes(&repo);
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "reviewStore" | "reviewGit" => {
                let repo = message
                    .get("repo")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or_else(|| self.current_repository.clone());
                let Some(repo) = repo else {
                    return;
                };
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                let is_store = command == "reviewStore";
                let message = message.clone();
                thread::spawn(move || {
                    let response = if is_store {
                        super::review_store::handle(&repo, &message)
                    } else {
                        graph.review_git(&repo, &message)
                    };
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "commitComparison" => {
                let Some(repo) = self.current_repository.clone() else {
                    return;
                };
                let from_hash = message
                    .get("fromHash")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let to_hash = message
                    .get("toHash")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let seq = self.comparison_seq.fetch_add(1, Ordering::Relaxed) + 1;
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_comparison(&repo, &from_hash, &to_hash);
                    let _ = tx.send(CoreEvent::Comparison {
                        sequence: seq,
                        response,
                    });
                });
            }
            "fullDiffContent" => {
                let Some(repo) = self.current_repository.clone() else {
                    return;
                };
                let from_hash = message
                    .get("fromHash")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let to_hash = message
                    .get("toHash")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let old_path = message
                    .get("oldFilePath")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let new_path = message
                    .get("newFilePath")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let change_type = message
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("M")
                    .to_string();
                let staged = message.get("staged").and_then(Value::as_bool);
                let seq = self.full_diff_seq.fetch_add(1, Ordering::Relaxed) + 1;
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_full_diff(
                        &repo,
                        &from_hash,
                        &to_hash,
                        &old_path,
                        &new_path,
                        &change_type,
                        staged,
                    );
                    let _ = tx.send(CoreEvent::FullDiff {
                        sequence: seq,
                        response,
                    });
                });
            }
            "authorIdentity" => {
                let repo = self.current_repository.clone().unwrap_or_default();
                let graph = Arc::clone(&self.graph);
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let response = graph.load_author_identity(&repo);
                    let _ = tx.send(CoreEvent::PageMessage(response));
                });
            }
            "repoInProgress" => {
                self.send_in_progress();
            }
            "submoduleStatus" => {
                let repo = self.current_repository.clone().unwrap_or_default();
                let root = self.root_for(&repo);
                let cached = self.submodules.get(&root).cloned().unwrap_or_default();
                self.send_page(json!({
                    "command": "submoduleStatus",
                    "repo": root,
                    "submodules": cached,
                }));
                if !root.is_empty() {
                    self.scan_submodules(root);
                }
            }
            "submoduleUpdate" => {
                let target = message
                    .get("repo")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or_else(|| self.current_repository.clone())
                    .unwrap_or_default();
                let root = self.root_for(&target);
                let runner = self.runner.clone();
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let reply = run_action(&runner, &root, &json!({ "command": "submoduleUpdate" }));
                    let status = reply.and_then(|reply| reply["status"].as_str().map(str::to_string));
                    let _ = tx.send(CoreEvent::SubmoduleUpdated { root, status });
                });
            }
            "copyToClipboard" => {
                let kind = message
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let data = message
                    .get("data")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                self.queue_os(
                    OsAction::WriteClipboard,
                    data,
                    PendingOsKind::CopyToClipboard { kind },
                );
            }
            "openExternalUrl" => {
                let url = message
                    .get("url")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                self.queue_os(OsAction::OpenUrl, url, PendingOsKind::OpenExternalUrl);
            }
            "getRelativeTimeDiff" => {
                self.send_page(json!({ "command": "getRelativeTimeDiff", "value": "" }));
            }
            "fetchAvatar" => {
                if let Some(email) = message.get("email").and_then(Value::as_str) {
                    if !email.trim().is_empty() {
                        let url = gravatar_url(email);
                        self.queue_os(
                            OsAction::FetchUrl,
                            url,
                            PendingOsKind::FetchAvatar {
                                email: email.to_string(),
                            },
                        );
                    }
                }
            }
            "runTool" => {
                self.handle_run_tool(&message);
            }
            _ => {
                let repo = self.current_repository.clone().unwrap_or_default();
                let msg_clone = message.clone();
                let runner = self.runner.clone();
                let tx = self.tx.clone();
                thread::spawn(move || {
                    if let Some(response) = run_action(&runner, &repo, &msg_clone) {
                        let _ = tx.send(CoreEvent::ActionCompleted { repo, response });
                    }
                });
            }
        }
    }

    pub fn receive_os_result(&mut self, request_id: u32, accepted: bool, value: &str, error: &str) {
        let Some(kind) = self.pending_os.remove(&request_id) else {
            return;
        };
        match kind {
            PendingOsKind::PickFolder => {
                if accepted && !value.trim().is_empty() {
                    self.open_folder(value.to_string());
                } else if !error.is_empty() && self.repos.all().is_empty() {
                    self.send_repository_required(error);
                }
            }
            PendingOsKind::CopyToClipboard { kind } => {
                self.send_page(json!({
                    "command": "copyToClipboard",
                    "type": kind,
                    "success": accepted && error.is_empty(),
                }));
            }
            PendingOsKind::OpenExternalUrl => {
                self.send_page(json!({
                    "command": "openExternalUrl",
                    "error": if error.is_empty() { Value::Null } else { json!(error) },
                }));
            }
            PendingOsKind::RevealCommitsRepo => {
                if !error.is_empty() {
                    self.send_commits_repo_status(&format!("Could not open the folder: {error}"));
                }
            }
            PendingOsKind::RevealInstallation => {
                if !error.is_empty() {
                    self.send_install_status(&format!("Could not open the folder: {error}"));
                }
            }
            PendingOsKind::FetchAvatar { email } => {
                if accepted && !value.is_empty() {
                    self.send_page(json!({
                        "command": "fetchAvatar",
                        "email": email,
                        "image": format!("data:{value}"),
                    }));
                }
            }
        }
    }

    pub fn receive_install_result(&mut self, request_id: u32, outcome: InstallOutcome<'_>) {
        let Some(kind) = self.pending_install.remove(&request_id) else {
            return;
        };
        match kind {
            PendingInstallKind::Check => match outcome {
                InstallOutcome::Available { version } => {
                    self.update_available_version = Some(version.to_string());
                    self.send_page(json!({
                        "command": "standaloneUpdateStatus",
                        "available": true,
                        "version": version,
                        "ready": false,
                        "message": "",
                    }));
                }
                InstallOutcome::UpToDate | InstallOutcome::Failed { .. } => {}
                _ => {}
            },
            PendingInstallKind::Stage => {
                self.staging_update = false;
                match outcome {
                    InstallOutcome::Staged { version } => {
                        self.send_page(json!({
                            "command": "standaloneUpdateStatus",
                            "available": true,
                            "version": version,
                            "ready": true,
                            "message": format!("Update {version} ready. Restart Commits to apply."),
                        }));
                    }
                    InstallOutcome::Failed { reason } => {
                        let version = self.update_available_version.clone().unwrap_or_default();
                        self.send_page(json!({
                            "command": "standaloneUpdateStatus",
                            "available": !version.is_empty(),
                            "version": version,
                            "ready": false,
                            "message": reason,
                        }));
                    }
                    _ => {}
                }
            }
            PendingInstallKind::LastApplied => {
                if let InstallOutcome::LastApplied {
                    previous: Some(prev),
                    current,
                } = outcome
                {
                    if prev != current {
                        self.send_install_status(&format!("Updated to {current}"));
                    }
                }
            }
            PendingInstallKind::Install { register } => match outcome {
                InstallOutcome::Installed { fresh } => {
                    self.install_status = if fresh {
                        String::from("done")
                    } else {
                        String::from("staged")
                    };
                    if register {
                        self.queue_install(
                            InstallAction::Register,
                            PendingInstallKind::RegisterAfterInstall { fresh },
                        );
                        return;
                    }
                    self.send_install_status(installed_message(fresh));
                }
                InstallOutcome::Failed { reason } => {
                    self.send_install_status(reason);
                }
                _ => {}
            },
            PendingInstallKind::RegisterAfterInstall { fresh } => match outcome {
                InstallOutcome::Registered { registered } => {
                    self.set_registered(registered);
                    self.send_install_status(installed_message(fresh));
                }
                InstallOutcome::Failed { reason } => {
                    self.send_install_status(&format!(
                        "Installed, but registration failed: {reason}"
                    ));
                }
                _ => {}
            },
            PendingInstallKind::Register => match outcome {
                InstallOutcome::Registered { registered } => {
                    self.set_registered(registered);
                    self.send_install_status("Registered with desktop.");
                }
                InstallOutcome::Failed { reason } => {
                    self.send_install_status(reason);
                }
                _ => {}
            },
            PendingInstallKind::Unregister => match outcome {
                InstallOutcome::Registered { registered } => {
                    self.set_registered(registered);
                    self.send_install_status("Unregistered from desktop.");
                }
                InstallOutcome::Failed { reason } => {
                    self.send_install_status(reason);
                }
                _ => {}
            },
        }
    }

    fn send_agent_report(&mut self) {
        self.send_page(json!({
            "command": "agentProgress",
            "report": self.agent_report,
        }));
    }

    pub fn receive_ai_result(&mut self, request_id: u32, result: &str) {
        let Some(kind) = self.pending_ai.remove(&request_id) else {
            return;
        };
        let result: Value = serde_json::from_str(result)
            .unwrap_or_else(|error| json!({ "error": error.to_string() }));
        match kind {
            PendingAiKind::Page { request_id } => self.send_page(json!({
                "command": "standaloneAiResult",
                "requestId": request_id,
                "result": result,
            })),
            PendingAiKind::InspectInstalled => {
                for request in skill_updates::requests(&result) {
                    self.queue_ai(request.to_string(), PendingAiKind::UpdateInstalled);
                }
            }
            PendingAiKind::UpdateInstalled => {}
        }
        for error in skill_updates::errors(&result) {
            self.logger.warn("ai", &error);
        }
    }

    /// Drains background worker events and polls helper prompts on each engine tick.
    pub fn tick(&mut self) -> (Vec<String>, Vec<BusCommand>) {
        for prompt in self.prompts.poll() {
            self.send_page(json!({
                "command": "standaloneCredentialPrompt",
                "id": prompt.id,
                "kind": prompt.kind,
                "message": prompt.message,
            }));
        }

        let events: Vec<CoreEvent> = self.rx.try_iter().collect();
        for event in events {
            self.handle_event(event);
        }

        (
            std::mem::take(&mut self.outbound_page),
            std::mem::take(&mut self.outbound_bus),
        )
    }

    pub fn shutdown(&mut self) {
        self.watcher.stop_all();
    }

    fn handle_event(&mut self, event: CoreEvent) {
        match event {
            CoreEvent::PageMessage(msg) => self.send_page(msg),
            CoreEvent::AgentReport { repo, report } => {
                // One read before the repository was changed is another's.
                if self.current_repository.as_deref() == Some(repo.as_str()) {
                    self.agent_report = report;
                    self.send_agent_report();
                }
            }
            CoreEvent::Health { generation, health } => {
                if generation != self.health_generation {
                    return;
                }
                let payload = json!({
                    "command": "repoHealth",
                    "repository": health.repository,
                    "facts": health.facts,
                    "verdict": health.verdict,
                    "branch": health.branch,
                    "head": health.head,
                    "workingTree": health.working_tree,
                });
                self.latest_health = Some(health);
                self.send_page(payload);
            }
            CoreEvent::FullDiff { sequence, response } => {
                if sequence == self.full_diff_seq.load(Ordering::Relaxed) {
                    self.send_page(response);
                }
            }
            CoreEvent::InProgress { request, repo, state } => {
                let same_repo = self.current_repository.as_deref() == Some(repo.as_str());
                if same_repo && request == self.in_progress_request {
                    self.send_page(json!({ "command": "repoInProgress", "state": state }));
                }
            }
            CoreEvent::Comparison { sequence, response } => {
                if sequence == self.comparison_seq.load(Ordering::Relaxed) {
                    self.send_page(response);
                }
            }
            CoreEvent::CommitsLoaded { response } => {
                self.send_page(response);
                if let Some(target) = self.pending_navigation.take() {
                    self.execute_navigation(target);
                }
            }
            CoreEvent::ActionCompleted { repo, response } => {
                if !repo.is_empty() {
                    self.graph.invalidate(&repo);
                }
                self.send_page(response);
                self.refresh_health();
            }
            CoreEvent::SubmodulesScanned { root, entries } => {
                self.scanning_submodule_roots.remove(&root);
                let changed = self.submodules.get(&root) != Some(&entries);
                self.submodules.insert(root.clone(), entries.clone());
                self.send_page(json!({
                    "command": "submoduleStatus",
                    "repo": root,
                    "submodules": entries,
                }));
                if changed {
                    self.send_repos();
                }
                if self.rescan_submodule_roots.remove(&root) {
                    self.scan_submodules(root);
                }
            }
            CoreEvent::SubmoduleUpdated { root, status } => {
                self.graph.invalidate(&root);
                self.send_page(json!({
                    "command": "submoduleUpdate",
                    "status": status,
                }));
                self.refresh_health();
                self.scan_submodules(root);
            }
            CoreEvent::FolderOpened { paths, error } => {
                if !paths.is_empty() {
                    self.repos.replace_external(&paths);
                    let first = paths[0].clone();
                    self.select_repository(&first, true);
                    self.send_repos();
                } else {
                    let message = error.unwrap_or_else(|| {
                        String::from("No Git repository was found in that folder.")
                    });
                    if self.repos.all().is_empty() {
                        self.send_repository_required(&message);
                    } else {
                        self.send_page(json!({
                            "command": "standaloneNotice",
                            "message": message,
                        }));
                    }
                }
            }
            CoreEvent::CommitsRepoCloned { ok, error } => {
                self.cloning_commits_repo = false;
                if ok {
                    self.send_commits_repo_status("Cloned Commits repository.");
                } else {
                    self.send_commits_repo_status(&format!("Clone failed: {error}"));
                }
            }
            CoreEvent::Watch(event) => {
                if event.request_id != self.watch_request_id {
                    return;
                }
                match event.kind {
                    WatchKind::Full => {
                        self.graph.invalidate(&event.repository);
                        self.refresh_health();
                        self.send_page(json!({ "command": "refresh", "scope": "all" }));
                    }
                    WatchKind::Lightweight => {
                        self.send_page(json!({ "command": "refresh", "scope": "worktree" }));
                    }
                }
            }
            CoreEvent::NavigationResolved {
                generation,
                hash,
                label,
                is_branch,
            } => {
                if generation != self.nav_generation {
                    return;
                }
                match hash {
                    Some(hash) => {
                        if let Some(repo) = self.current_repository.clone() {
                            let max_commits =
                                navigation_max_commits(&self.settings).clamp(1, MAX_LOADED_COMMITS);
                            let branch_name = if is_branch { label } else { String::new() };
                            let graph = Arc::clone(&self.graph);
                            let tx = self.tx.clone();
                            thread::spawn(move || {
                                let response = graph.load_commits(
                                    &repo,
                                    &branch_name,
                                    None,
                                    max_commits,
                                    true,
                                    true,
                                );
                                let _ = tx.send(CoreEvent::PageMessage(response));
                                let _ = tx.send(CoreEvent::PageMessage(json!({
                                    "command": "standaloneNavigate",
                                    "hash": hash,
                                })));
                            });
                        }
                    }
                    None => {
                        self.send_page(json!({
                            "command": "standaloneNotice",
                            "message": format!("Could not find {label} in this repository."),
                        }));
                    }
                }
            }
        }
    }

    fn select_repository(&mut self, repo: &str, record_recent: bool) {
        let trimmed = repo.trim();
        if trimmed.is_empty() {
            return;
        }
        let changed = self.current_repository.as_deref() != Some(trimmed);
        self.current_repository = Some(trimmed.to_string());
        if record_recent {
            self.state_store.record_recent(trimmed);
            self.send_recent_repositories();
        }
        if changed {
            self.latest_health = None;
            self.switch_watch(trimmed);
            self.ai_workspace.set(Some(trimmed.into()));
            self.agent_report = agent_report::none();
            self.send_agent_report();
            self.agent_reports.follow(Path::new(trimmed));
        }
        self.refresh_health();
    }

    fn switch_watch(&mut self, repo: &str) {
        if self.watched_repository.as_deref() == Some(repo) {
            return;
        }
        if self.watch_request_id != 0 {
            self.watcher.stop(self.watch_request_id);
        }
        self.watch_request_id = self.watch_request_id.wrapping_add(1).max(1);
        self.watched_repository = Some(repo.to_string());
        let tx = self.tx.clone();
        if let Err(error) = self.watcher.start(
            self.watch_request_id,
            repo.to_string(),
            Arc::new(move |event| {
                let _ = tx.send(CoreEvent::Watch(event));
            }),
        ) {
            self.logger
                .warn("commits", &format!("could not watch {repo}: {error}"));
        }
    }

    fn refresh_health(&mut self) {
        let Some(repo) = self.current_repository.clone() else {
            return;
        };
        self.health_generation = self.health_generation.wrapping_add(1);
        let generation = self.health_generation;
        let runner = self.runner.clone();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let health = read_health(&runner, &repo);
            let _ = tx.send(CoreEvent::Health { generation, health });
        });
    }

    fn send_in_progress(&mut self) {
        let Some(repo) = self.current_repository.clone() else {
            self.send_page(json!({ "command": "repoInProgress", "state": null }));
            return;
        };
        self.in_progress_request += 1;
        let request = self.in_progress_request;
        let runner = self.runner.clone();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let state = read_in_progress(&runner, &repo);
            let _ = tx.send(CoreEvent::InProgress { request, repo, state });
        });
    }

    fn send_repos(&mut self) {
        let all = self.repos.all();
        if let Some(current) = self.current_repository.clone() {
            let root = self.root_for(&current);
            if !root.is_empty() && self.requested_submodule_roots.insert(root.clone()) {
                self.scan_submodules(root);
            }
        }
        let repos_obj = repository_rows(&all, &self.submodules);
        self.send_page(json!({
            "command": "loadRepos",
            "repos": Value::Object(repos_obj),
            "lastActiveRepo": self.current_repository,
        }));
    }

    fn root_for(&self, repo: &str) -> String {
        let norm = normalize_key(repo);
        let mut outermost = repo.to_string();
        for candidate in self.repos.all() {
            let cand_norm = normalize_key(&candidate);
            if norm.starts_with(&format!("{cand_norm}/"))
                && cand_norm.len() < normalize_key(&outermost).len()
            {
                outermost = candidate;
            }
        }
        outermost
    }

    fn scan_submodules(&mut self, root: String) {
        if !self.scanning_submodule_roots.insert(root.clone()) {
            self.rescan_submodule_roots.insert(root);
            return;
        }
        let runner = self.runner.clone();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let res = runner.run_simple(
                &root,
                vec!["submodule".into(), "status".into(), "--recursive".into()],
                vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())],
                15_000,
            );
            let entries = if res.is_ok() {
                parse_submodule_entries(&res.stdout_lossy())
            } else {
                Vec::new()
            };
            let _ = tx.send(CoreEvent::SubmodulesScanned { root, entries });
        });
    }

    fn open_folder(&self, path: String) {
        let tx = self.tx.clone();
        thread::spawn(move || {
            let trimmed = path.trim();
            if trimmed.is_empty() {
                let _ = tx.send(CoreEvent::FolderOpened {
                    paths: Vec::new(),
                    error: Some(String::from("Please choose a repository folder.")),
                });
                return;
            }
            let found = commits_os::discover::find_repositories(Path::new(trimmed));
            let paths: Vec<String> = found
                .into_iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            let _ = tx.send(CoreEvent::FolderOpened { paths, error: None });
        });
    }

    fn clone_commits_repo(&mut self) {
        let Ok(status) = self.commits_repo.status() else {
            self.send_commits_repo_status("Could not resolve ~/.commits/repo.");
            return;
        };
        if status.exists {
            self.send_commits_repo_status("Repository already exists.");
            return;
        }
        if self.cloning_commits_repo {
            return;
        }
        self.cloning_commits_repo = true;
        self.send_commits_repo_status("Cloning…");
        let runner = self.runner.clone();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let res = runner.run_simple(
                status.parent_path,
                vec!["clone".into(), COMMITS_REPO_URL.into(), status.path],
                Vec::new(),
                120_000,
            );
            let _ = tx.send(CoreEvent::CommitsRepoCloned {
                ok: res.is_ok(),
                error: if res.is_ok() {
                    String::new()
                } else {
                    res.error_message()
                },
            });
        });
    }

    fn handle_run_tool(&self, message: &Value) {
        let program = message
            .get("program")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let args: Vec<String> = message
            .get("args")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let diff = message.get("diff").cloned();
        let repo = self.current_repository.clone().unwrap_or_default();
        let runner = self.runner.clone();
        let graph = Arc::clone(&self.graph);
        let tx = self.tx.clone();

        thread::spawn(move || {
            let (left, right) = if let Some(diff_obj) = diff.as_ref().and_then(Value::as_object) {
                let from_hash = diff_obj
                    .get("fromHash")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let to_hash = diff_obj.get("toHash").and_then(Value::as_str).unwrap_or("");
                let old_path = diff_obj
                    .get("oldFilePath")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let new_path = diff_obj
                    .get("newFilePath")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let change_type = diff_obj.get("type").and_then(Value::as_str).unwrap_or("M");
                let base = graph.resolve_diff_base(&repo, from_hash, to_hash);
                let left_bytes = if change_type == "A" {
                    Vec::new()
                } else {
                    let res = runner.run_simple(
                        &repo,
                        vec!["show".into(), format!("{base}:{old_path}")],
                        vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())],
                        30_000,
                    );
                    if res.is_ok() {
                        res.stdout
                    } else {
                        Vec::new()
                    }
                };
                let right_bytes = if change_type == "D" {
                    Vec::new()
                } else {
                    let res = runner.run_simple(
                        &repo,
                        vec!["show".into(), format!("{to_hash}:{new_path}")],
                        vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())],
                        30_000,
                    );
                    if res.is_ok() {
                        res.stdout
                    } else {
                        Vec::new()
                    }
                };
                (
                    Some(ToolBlob {
                        name: old_path.to_string(),
                        bytes: left_bytes,
                    }),
                    Some(ToolBlob {
                        name: new_path.to_string(),
                        bytes: right_bytes,
                    }),
                )
            } else {
                (None, None)
            };

            let status = match commits_os::run_tool(&ToolRun {
                program,
                args,
                left,
                right,
            }) {
                Ok(()) => None,
                Err(error) => Some(error),
            };
            let _ = tx.send(CoreEvent::ActionCompleted {
                repo: String::new(),
                response: json!({ "command": "runTool", "status": status }),
            });
        });
    }

    fn start_github_sign_in(&self, prompt_id: String) {
        let tx = self.tx.clone();
        thread::spawn(move || {
            let started = match commits_os::github_auth::start_device_flow() {
                Ok(raw) => raw,
                Err(error) => {
                    let _ = tx.send(CoreEvent::PageMessage(json!({
                        "command": "githubSignIn",
                        "promptId": prompt_id,
                        "signInStatus": "error",
                        "message": error,
                    })));
                    return;
                }
            };
            let lines: Vec<&str> = started.lines().collect();
            if lines.len() < 5 {
                let _ = tx.send(CoreEvent::PageMessage(json!({
                    "command": "githubSignIn",
                    "promptId": prompt_id,
                    "signInStatus": "error",
                    "message": "Unexpected device-flow response from GitHub.",
                })));
                return;
            }
            let (user_code, verification_uri, device_code, interval, expires_in) =
                (lines[0], lines[1], lines[2], lines[3], lines[4]);
            let _ = tx.send(CoreEvent::PageMessage(json!({
                "command": "githubSignIn",
                "promptId": prompt_id,
                "signInStatus": "code",
                "userCode": user_code,
                "verificationUri": verification_uri,
            })));
            let poll_req = format!("{device_code}\n{interval}\n{expires_in}");
            match commits_os::github_auth::poll_for_token(&poll_req) {
                Ok(token) => {
                    if let Err(error) = commits_os::github_auth::store_token(&token) {
                        let _ = tx.send(CoreEvent::PageMessage(json!({
                            "command": "githubSignIn",
                            "promptId": prompt_id,
                            "signInStatus": "error",
                            "message": error,
                        })));
                        return;
                    }
                    let _ = commits_os::rendezvous::reply(
                        &commits_os::prompt_directory(),
                        &prompt_id,
                        "x-access-token",
                    );
                    let _ = tx.send(CoreEvent::PageMessage(json!({
                        "command": "githubSignIn",
                        "promptId": prompt_id,
                        "signInStatus": "done",
                    })));
                }
                Err(error) => {
                    let _ = tx.send(CoreEvent::PageMessage(json!({
                        "command": "githubSignIn",
                        "promptId": prompt_id,
                        "signInStatus": "error",
                        "message": error,
                    })));
                }
            }
        });
    }

    fn execute_navigation(&mut self, target: NavigationTarget) {
        if let Some(commit) = target.commit {
            self.resolve_and_navigate(commit, false);
        } else if let Some(branch) = target.branch {
            self.resolve_and_navigate(branch, true);
        } else if let Some(show) = target.show {
            match show.as_str() {
                "changes" | "conflicts" => {
                    self.send_in_progress();
                    self.send_page(json!({ "command": "standaloneNavigate", "hash": "*" }));
                }
                "graph" => {
                    self.send_page(json!({ "command": "standaloneNavigate", "hash": null }));
                }
                _ => {}
            }
        }
    }

    fn resolve_and_navigate(&mut self, target: String, is_branch: bool) {
        let Some(repo) = self.current_repository.clone() else {
            return;
        };
        self.nav_generation = self.nav_generation.wrapping_add(1);
        let generation = self.nav_generation;
        let runner = self.runner.clone();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let res = runner.run_simple(
                &repo,
                vec![
                    "rev-parse".into(),
                    "--verify".into(),
                    "--end-of-options".into(),
                    format!("{target}^{{commit}}"),
                ],
                vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())],
                15_000,
            );
            let hash = if res.is_ok() {
                let h = res.stdout_lossy().trim().to_string();
                (!h.is_empty()).then_some(h)
            } else {
                None
            };
            let _ = tx.send(CoreEvent::NavigationResolved {
                generation,
                hash,
                label: target,
                is_branch,
            });
        });
    }

    fn send_sources(&mut self) {
        let sources = self.sources_reader.read();
        self.send_page(json!({
            "command": "standaloneSources",
            "sources": sources,
        }));
    }

    fn send_recent_repositories(&mut self) {
        self.send_page(json!({
            "command": "standaloneRecentRepositories",
            "recent": self.state_store.state().recent_repositories,
            "lastActive": self.state_store.state().last_active_repository,
        }));
    }

    fn send_repository_required(&mut self, error: &str) {
        self.send_page(json!({
            "command": "standaloneRepositoryRequired",
            "recent": self.state_store.state().recent_repositories,
            "lastActive": self.state_store.state().last_active_repository,
            "error": error,
        }));
    }

    fn send_commits_repo_status(&mut self, message: &str) {
        let (exists, path) = match self.commits_repo.status() {
            Ok(status) => (status.exists, status.path),
            Err(_) => (false, String::new()),
        };
        self.send_page(json!({
            "command": "standaloneCommitsRepoStatus",
            "exists": exists,
            "path": path,
            "message": message,
        }));
    }

    fn set_registered(&mut self, registered: bool) {
        self.install_registration = String::from(if registered {
            "registered"
        } else {
            "unregistered"
        });
    }

    fn send_install_status(&mut self, message: &str) {
        self.send_page(json!({
            "command": "standaloneInstallStatus",
            "status": self.install_status,
            "registration": self.install_registration,
            "version": self.app_version,
            "folder": installation::folder(),
            "message": message,
        }));
    }

    fn send_page(&mut self, value: Value) {
        if let Ok(text) = serde_json::to_string(&value) {
            self.outbound_page.push(text);
        }
    }

    fn next_bus_id(&mut self) -> u32 {
        let id = self.next_bus_id;
        self.next_bus_id = self.next_bus_id.wrapping_add(1).max(1);
        id
    }

    fn queue_os(&mut self, action: OsAction, value: String, kind: PendingOsKind) {
        let request_id = self.next_bus_id();
        self.pending_os.insert(request_id, kind);
        self.outbound_bus.push(BusCommand::Os {
            request_id,
            action,
            value,
        });
    }

    fn queue_install(&mut self, action: InstallAction, kind: PendingInstallKind) {
        let request_id = self.next_bus_id();
        self.pending_install.insert(request_id, kind);
        self.outbound_bus
            .push(BusCommand::Install { request_id, action });
    }

    fn queue_ai(&mut self, request: String, kind: PendingAiKind) {
        let request_id = self.next_bus_id();
        self.pending_ai.insert(request_id, kind);
        self.outbound_bus.push(BusCommand::Ai {
            request_id,
            request,
        });
    }
}

fn installed_message(fresh: bool) -> &'static str {
    if fresh {
        "Commits is installed. This copy is no longer needed."
    } else {
        "Commits is installed. Restart it to use the new version."
    }
}

/// The rows of the repository dropdown: every repository the user opened, at
/// the left margin, plus every submodule a scan found, nested under its root.
///
/// Only submodules indent. A repository that merely sits inside another one
/// -- a clone someone put there -- is its own project and stays at the left
/// margin. Roots are walked outermost first and a row is placed once, because
/// `--recursive` from the outermost root already knows every level, while a
/// nested repository's own scan would restart its submodules at depth 1.
/// A submodule that is also an opened repository keeps the opened path as its
/// key, so it is listed once.
fn repository_rows(
    all: &[String],
    submodules: &HashMap<String, Vec<SubmoduleView>>,
) -> serde_json::Map<String, Value> {
    let mut rows = serde_json::Map::new();
    let mut key_for: HashMap<String, String> = HashMap::new();
    for path in all {
        rows.insert(path.clone(), json!({ "depth": 0 }));
        key_for.insert(normalize_key(path), path.clone());
    }
    let mut roots: Vec<&String> = submodules
        .keys()
        .filter(|root| key_for.contains_key(&normalize_key(root)))
        .collect();
    roots.sort_by_key(|root| root.len());
    let mut placed: HashSet<String> = HashSet::new();
    for root in roots {
        if placed.contains(&normalize_key(root)) {
            continue;
        }
        let entries = &submodules[root];
        for entry in entries {
            let joined = format!("{}/{}", root.trim_end_matches(['/', '\\']), entry.path);
            let norm = normalize_key(&joined);
            if !placed.insert(norm.clone()) {
                continue;
            }
            let nesting = entries
                .iter()
                .filter(|other| {
                    other.path != entry.path && entry.path.starts_with(&format!("{}/", other.path))
                })
                .count();
            let key = key_for.get(&norm).cloned().unwrap_or(joined);
            rows.insert(
                key,
                json!({ "depth": nesting + 1, "submodule": entry.state }),
            );
        }
    }
    rows
}

#[cfg(test)]
mod repository_rows_tests {
    use super::*;

    fn sub(path: &str) -> SubmoduleView {
        SubmoduleView {
            path: path.to_string(),
            state: "current",
        }
    }

    #[test]
    fn lists_scanned_submodules_nested_under_their_root() {
        let all = vec!["/r".to_string()];
        let scans = HashMap::from([(
            "/r".to_string(),
            vec![sub("a"), sub("a/vendor/b"), sub("c")],
        )]);
        let rows = repository_rows(&all, &scans);
        assert_eq!(rows["/r"]["depth"], 0);
        assert_eq!(rows["/r/a"]["depth"], 1);
        assert_eq!(rows["/r/a/vendor/b"]["depth"], 2);
        assert_eq!(rows["/r/c"]["submodule"], "current");
    }

    #[test]
    fn keeps_an_opened_submodule_once_and_a_plain_nested_clone_at_the_margin() {
        let all = vec!["/r".to_string(), "/r/a".to_string(), "/r/clone".to_string()];
        let scans = HashMap::from([
            ("/r".to_string(), vec![sub("a"), sub("a/b")]),
            ("/r/a".to_string(), vec![sub("b")]),
        ]);
        let rows = repository_rows(&all, &scans);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows["/r/a"]["depth"], 1);
        assert_eq!(rows["/r/a/b"]["depth"], 2);
        assert_eq!(rows["/r/clone"]["depth"], 0);
    }
}
