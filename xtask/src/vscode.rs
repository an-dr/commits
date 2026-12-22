//! The VS Code extension in `apps/vscode`: a self-contained npm project that
//! xtask only drives. npm, esbuild and vsce do the work.
use std::fs;
use std::path::{Path, PathBuf};

use crate::{agent_plugins, process, Result};

/// Platforms whose `bones-ai` command a release carries: the folder name, as
/// Node.js names the platform, and the Rust target. musl, so that the Linux
/// one runs on every distribution.
const PLATFORMS: [(&str, &str); 3] = [
    ("win32-x64", "x86_64-pc-windows-msvc"),
    ("win32-arm64", "aarch64-pc-windows-msvc"),
    ("linux-x64", "x86_64-unknown-linux-musl"),
];

/// Which `bones-ai` commands go into the package.
#[derive(Clone, Copy, PartialEq)]
pub enum Commands {
    /// Built now, for trying the extension here.
    ThisPlatform,
    /// Every shipped platform's, each built before by [`build_command`].
    Prebuilt,
}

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
pub fn dist(root: &Path, commands: Commands) -> Result {
    package(root, commands).map(|_| ())
}

/// Builds the `bones-ai` command the extension runs into
/// `apps/vscode/ai/bin/<platform>/`, for this platform without a `target`.
pub fn build_command(root: &Path, target: Option<&str>) -> Result {
    let platform = match target {
        Some(target) => PLATFORMS
            .iter()
            .find(|(_, triple)| *triple == target)
            .map(|(platform, _)| (*platform).to_owned())
            .ok_or_else(|| {
                let known: Vec<_> = PLATFORMS.iter().map(|(_, triple)| *triple).collect();
                format!("the extension ships no command for {target}; use {}", known.join(", "))
            })?,
        None => this_platform(),
    };
    let target_dir = root.join("target/bones-ai");
    let mut command = process::cargo(root);
    command
        .args(["build", "--release", "--locked", "-p", "bones-ai"])
        .args(["--manifest-path", "vendor/bones/Cargo.toml", "--target-dir"])
        .arg(&target_dir);
    if let Some(target) = target {
        command.args(["--target", target]);
    }
    process::run(&format!("Build bones-ai for {platform}"), &mut command)?;
    let name = command_name(&platform);
    let built = target_dir.join(target.unwrap_or_default()).join("release");
    let folder = command_folder(root).join(&platform);
    fs::create_dir_all(&folder)?;
    crate::dist::copy(&built.join(name), &folder.join(name))
}

fn command_folder(root: &Path) -> PathBuf {
    root.join("apps/vscode/ai/bin")
}

fn command_name(platform: &str) -> &'static str {
    if platform.starts_with("win32-") {
        "bones-ai.exe"
    } else {
        "bones-ai"
    }
}

/// This platform as Node.js names it: `process.platform`-`process.arch`.
fn this_platform() -> String {
    let system = match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    };
    let architecture = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    format!("{system}-{architecture}")
}

/// Fills `apps/vscode/ai/` with what the AI commands need.
fn stage_ai(root: &Path, commands: Commands) -> Result {
    agent_plugins::stage(root, &root.join("apps/vscode/ai/agent-plugins"))?;
    let folder = command_folder(root);
    if commands == Commands::Prebuilt {
        return require_commands(&folder);
    }
    if folder.exists() {
        fs::remove_dir_all(&folder)?;
    }
    build_command(root, None)
}

fn require_commands(folder: &Path) -> Result {
    for (platform, target) in PLATFORMS {
        let path = folder.join(platform).join(command_name(platform));
        if !path.is_file() {
            return Err(format!(
                "{} is missing; run cargo xtask dist --part vscode-ai --target {target}",
                path.display()
            )
            .into());
        }
    }
    Ok(())
}

/// Packages the extension and installs it into VS Code with its `code` command.
pub fn install(root: &Path) -> Result {
    let vsix = package(root, Commands::ThisPlatform)?;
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

fn package(root: &Path, commands: Commands) -> Result<PathBuf> {
    let extension = Extension::read(root)?;
    stage_ai(root, commands)?;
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
/// unit tests the extension, then
/// checks its settings against the desktop app's catalog.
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
    fn a_release_needs_the_command_of_every_platform() {
        let folder = tempfile::tempdir().unwrap();
        for (platform, _) in PLATFORMS {
            assert!(require_commands(folder.path()).is_err());
            let path = folder.path().join(platform);
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join(command_name(platform)), b"binary").unwrap();
        }
        require_commands(folder.path()).unwrap();
    }
}
