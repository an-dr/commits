//! Compiles the shared core to the WebAssembly file the extension loads.
use std::fs;
use std::path::Path;

use crate::{process, App, Result};

const TARGET: &str = "wasm32-unknown-unknown";

/// Builds `dist/core/commits_core.wasm`, the same file for every platform.
pub fn build() -> Result {
    require_target()?;
    let app = App::read()?;
    process::run(
        "Build shared core",
        process::cargo(&app.root).args([
            "build", "--quiet", "--profile", "wasm", "-p", "commits-core-wasm", "--target", TARGET,
        ]),
    )?;
    let built = app.target_dir.join(TARGET).join("wasm/commits_core_wasm.wasm");
    let folder = app.root.join("dist/core");
    fs::create_dir_all(&folder)?;
    crate::dist::copy(&built, &folder.join("commits_core.wasm"))
}

/// Fails with the command that adds the target when this toolchain lacks it.
pub fn require_target() -> Result {
    let output = std::process::Command::new("rustc")
        .args(["--print", "target-libdir", "--target", TARGET])
        .output()?;
    let folder = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if folder.is_empty() || !Path::new(&folder).is_dir() {
        return Err(format!(
            "Rust cannot build WebAssembly yet; run: rustup target add {TARGET}"
        )
        .into());
    }
    Ok(())
}
