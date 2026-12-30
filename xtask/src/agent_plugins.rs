//! The AI skills both products ship, as Agent Plugins packages.
use std::fs;
use std::path::Path;

use crate::{dist::copy, Result};

/// Name and source of each: what a user of Commits needs, and nothing for
/// developing it. Both products offer every plugin staged here.
const PLUGINS: [(&str, &str); 2] = [
    ("commits", "assets/agent-plugins/commits"),
    (
        "transparent-agent",
        "vendor/transparent-agent/plugins/transparent-agent",
    ),
];

/// Makes the folder `staged` hold exactly the shipped plugins.
pub fn stage(root: &Path, staged: &Path) -> Result {
    if staged.exists() {
        fs::remove_dir_all(staged)?;
    }
    for (name, source) in PLUGINS {
        let (source, destination) = (root.join(source), staged.join(name));
        copy_folder(&source.join("skills"), &destination.join("skills"))?;
        copy(
            &source.join("plugin.json"),
            &destination.join("plugin.json"),
        )?;
        let instructions = source.join("instructions.md");
        if instructions.is_file() {
            copy(&instructions, &destination.join("instructions.md"))?;
        }
    }
    Ok(())
}

fn copy_folder(source: &Path, destination: &Path) -> Result {
    fs::create_dir_all(destination)?;
    let entries = fs::read_dir(source)
        .map_err(|error| format!("{}: {error}; update the submodules", source.display()))?;
    for entry in entries {
        let entry = entry?;
        let target = destination.join(entry.file_name());
        if !entry.file_type()?.is_dir() {
            copy(&entry.path(), &target)?;
        } else if entry.file_name() != "__pycache__" {
            copy_folder(&entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Staged as the products ship them, every plugin still loads and installs.
    #[test]
    fn stages_plugins_that_install_and_drops_stale_ones() {
        let temp = tempfile::tempdir().unwrap();
        let version = temp.path().join("1.2.3");
        let stale = version.join("agent-plugins/withdrawn");
        fs::create_dir_all(&stale).unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();

        stage(root, &version.join("agent-plugins")).unwrap();

        assert!(!stale.exists());
        let workspace = temp.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        for (name, _) in PLUGINS {
            let path = version.join("agent-plugins").join(name);
            let plugin = bones_engine_lib_ai::Plugin::read(&path).unwrap();
            assert_eq!(plugin.name, name);
            assert!(!plugin.skills.is_empty());
            // The line without which an agent may never report its progress.
            assert_eq!(plugin.instructions.is_some(), name == "transparent-agent");
            bones_engine_lib_ai::install_in_workspace(&plugin, &workspace, false).unwrap();
        }
        assert_eq!(bones_engine_lib_ai::check_workspace(&workspace), []);
    }
}
