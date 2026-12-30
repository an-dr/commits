// Release builds are a desktop app, so Windows must not open a console behind
// the window. Debug builds keep the console, which is where their logs go.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent_plugins;
mod backend;
mod commits_repo;
mod desktop;
mod diagnostics;
mod installation;
mod launch;
mod launch_request;
mod page;
mod repository_state;
mod settings;
mod sources;

/// Opens bones' loopback devtools channel when it holds a port number.
const CONTROL_PORT_VARIABLE: &str = "COMMITS_CONTROL_PORT";

fn main() {
    if let Err(error) = run() {
        eprintln!("fatal: {error}");
        report_fatal(&error.to_string());
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    satisfy_legacy_launcher();
    // A secondary launch must not rotate the primary process' diagnostic log.
    let primary = match bones_engine::instance::claim(
        installation::identity().app_stem,
        bones_engine::instance::Handoff {
            args: std::env::args().skip(1).collect(),
            cwd: std::env::current_dir()?,
        },
        std::time::Duration::from_secs(2),
    )? {
        bones_engine::instance::Claim::HandedOff => return Ok(()),
        bones_engine::instance::Claim::Primary(primary) => primary,
    };
    let logger = diagnostics::install();
    // Teed before any module takes a copy, so the control channel's `/logs`
    // sees every line `commits.log` does. Without the port nothing is kept.
    let control_logs = bones_engine::devtools::Devtools::requested(CONTROL_PORT_VARIABLE)
        .then(bones_engine::devtools::LogHistory::new);
    let logger = match &control_logs {
        Some(history) => logger.tee(std::sync::Arc::new(history.clone())),
        None => logger,
    };
    refresh_launcher(&logger);
    let mut control = bones_engine::devtools::Devtools::from_env(CONTROL_PORT_VARIABLE)
        .logger(logger.clone())
        // Page messages can carry credentials, so record only their topic.
        .redacting(|envelope| envelope.topic == "web/page-message");
    if let Some(history) = control_logs {
        control = control.log_history(history);
    }

    let page_html = page::read_page_html()?;
    let runner = commits_git::GitRunner::default().with_logger(logger.clone());
    let watcher = commits_watcher::RepoWatcher::default().with_logger(logger.clone());
    let state_dir = shared_data_dir("state");
    let startup_launch = launch::LaunchData::from_env();
    let ai_module = bones_engine::ai::AiModule::new(agent_plugins::setup());
    let core = backend::core::CommitsCore::new(
        runner,
        watcher,
        state_dir.clone(),
        startup_launch,
        ai_module.workspace(),
        logger.clone(),
    );
    let commits_module = backend::module::CommitsModule::new(core, page_html, logger.clone());

    bones_engine::Kernel::new()
        .logger(logger)
        .saves_dir(state_dir)
        .window("commits", 1440, 960)
        .min_window_size(1000, 700)
        .window_decorations(false)
        .web()
        .os()
        .single_instance(primary)
        .deployment(installation::config().integration(desktop::integration()?))
        .module(ai_module)
        .module(commits_module)
        .module(control)
        .run()?;
    Ok(())
}

/// Resolves `name` for the install-wide shared state directory so user state
/// survives self-updates instead of being siloed inside a version folder.
fn shared_data_dir(name: &str) -> std::path::PathBuf {
    bones_engine::deployment::Installation::new(installation::config())
        .shared_path(name)
        .unwrap_or_else(|| std::path::PathBuf::from(name))
}

/// Tells a launcher old enough to supervise that this process started.
fn satisfy_legacy_launcher() {
    let Ok(path) = std::env::var("COMMITS_HEALTH_MARKER") else {
        return;
    };
    if let Err(error) = std::fs::write(&path, []) {
        eprintln!("could not write the legacy launcher's marker at {path}: {error}");
    }
}

/// Installs the launcher that shipped with this version as the entry point,
/// when it differs from the one already there.
fn refresh_launcher(logger: &bones_engine::logging::Logger) {
    match bones_engine::deployment::Installation::new(installation::config()).refresh_launcher() {
        Ok(true) => logger.log(
            bones_engine::logging::Level::Info,
            "updater",
            "installed this version's launcher as the entry point",
        ),
        Ok(false) => {}
        Err(error) => logger.log(
            bones_engine::logging::Level::Warn,
            "updater",
            &format!("could not refresh the entry point: {error}"),
        ),
    }
}

/// Shows why startup failed. Release builds have no console, so without this
/// the `eprintln!` in `main` reaches nobody and the app just vanishes.
fn report_fatal(error: &str) {
    let log = diagnostics::log_path()
        .map(|path| path.display().to_string())
        .unwrap_or_else(|| String::from("(could not resolve the log path)"));
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title("commits could not start")
        .set_description(format!(
            "{error}\n\n\
             Details were written to:\n{log}"
        ))
        .show();
}
