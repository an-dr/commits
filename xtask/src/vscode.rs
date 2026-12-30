//! The VS Code extension in `apps/vscode`: a self-contained npm project that
//! xtask only drives. npm, esbuild and vsce do the work.
use std::fs;
use std::path::{Path, PathBuf};

use crate::{agent_plugins, process, Result};

/// The extension's folder and its version, read from its own manifest.
struct Extension {
    dir: PathBuf,
    version: String,
}

impl Extension {
    fn read(root: &Path) -> Result<Self> {
        let dir = root.join("apps/vscode");
        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join("package.json"))?)?;
        let version = manifest["version"]
            .as_str()
            .ok_or("apps/vscode/package.json has no version")?
            .to_owned();
        Ok(Self { dir, version })
    }

    /// `npm ci` against the extension's own lock file.
    fn install(&self) -> Result {
        process::run(
            "Install extension npm packages",
            &mut process::npm(&self.dir, &["ci", "--no-audit", "--no-fund"]),
        )
    }
}

/// Builds `dist/vscode/commits-<version>.vsix`. The bundle already contains
/// every runtime dependency, so vsce packages without node_modules.
pub fn dist(root: &Path) -> Result {
    package(root).map(|_| ())
}

/// Stages the shipped agent plugins into `apps/vscode/ai/` and removes any
/// leftover native `bones-ai` binaries from earlier builds.
fn stage_ai(root: &Path) -> Result {
    agent_plugins::stage(root, &root.join("apps/vscode/ai/agent-plugins"))?;
    let legacy_bin = root.join("apps/vscode/ai/bin");
    if legacy_bin.exists() {
        fs::remove_dir_all(&legacy_bin)?;
    }
    Ok(())
}

/// Packages the extension and installs it into VS Code with its `code` command.
pub fn install(root: &Path) -> Result {
    let vsix = package(root)?;
    let vsix_arg = vsix.to_str().ok_or("output path is not UTF-8")?;
    let mut command = if cfg!(windows) {
        let mut command = std::process::Command::new("cmd");
        command.args(["/d", "/c", "code.cmd"]);
        command
    } else {
        if process::find("code").is_none() {
            return Err(
                "VS Code's `code` command is not on PATH; install it from VS Code's \
                        Command Palette (Shell Command: Install 'code' command in PATH)"
                    .into(),
            );
        }
        std::process::Command::new("code")
    };
    command.args(["--install-extension", vsix_arg, "--force"]);
    process::run("Install extension in VS Code", &mut command)
}

fn package(root: &Path) -> Result<PathBuf> {
    let extension = Extension::read(root)?;
    stage_ai(root)?;
    extension.install()?;
    let out_dir = root.join("dist/vscode");
    fs::create_dir_all(&out_dir)?;
    let vsix = out_dir.join(format!("commits-{}.vsix", extension.version));
    let vsix_arg = vsix.to_str().ok_or("output path is not UTF-8")?;
    process::run(
        "Package extension",
        &mut process::npm(
            &extension.dir,
            &[
                "exec",
                "--",
                "vsce",
                "package",
                "--no-dependencies",
                // vsce resolves relative links in the README from the
                // repository root, not from the extension's folder.
                "--baseContentUrl",
                "https://github.com/an-dr/commits/blob/HEAD/apps/vscode",
                "--baseImagesUrl",
                "https://github.com/an-dr/commits/raw/HEAD/apps/vscode",
                "--out",
                vsix_arg,
            ],
        ),
    )?;
    println!("Extension package: {}", vsix.display());
    Ok(vsix)
}

/// Type checks, lints, format checks, checks the English string bundle and
/// unit tests the extension, then checks its settings against the desktop app's catalog.
pub fn test(root: &Path) -> Result {
    let extension = Extension::read(root)?;
    extension.install()?;
    for script in ["typecheck", "lint", "format", "l10n:check", "test"] {
        process::run(
            &format!("Extension {script}"),
            &mut process::npm(&extension.dir, &["run", script]),
        )?;
    }
    process::run(
        "Settings catalog check",
        &mut process::npm(root, &["run", "check:settings-compat"]),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage_ai_removes_legacy_binary_directory() {
        let root = tempfile::tempdir().unwrap();
        let plugin = root.path().join("assets/agent-plugins/commits");
        let transparent = root.path().join("vendor/transparent-agent/plugins/transparent-agent");
        fs::create_dir_all(plugin.join("skills")).unwrap();
        fs::write(plugin.join("plugin.json"), "{}").unwrap();
        fs::create_dir_all(transparent.join("skills")).unwrap();
        fs::write(transparent.join("plugin.json"), "{}").unwrap();

        let legacy = root.path().join("apps/vscode/ai/bin/linux-x64");
        fs::create_dir_all(&legacy).unwrap();
        fs::write(legacy.join("bones-ai"), b"binary").unwrap();

        stage_ai(root.path()).unwrap();

        assert!(!root.path().join("apps/vscode/ai/bin").exists());
        assert!(root.path().join("apps/vscode/ai/agent-plugins/commits/plugin.json").is_file());
    }
}
