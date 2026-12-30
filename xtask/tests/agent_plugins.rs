//! Installs each plugin under `assets/agent-plugins/` into an empty folder, as the
//! products do, so a plugin that no AI tool would load fails here.

use std::path::{Path, PathBuf};

use bones_engine_lib_ai::{check_workspace, install_in_workspace, Plugin};

fn plugins() -> Vec<PathBuf> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("assets/agent-plugins");
    std::fs::read_dir(root)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.is_dir())
        .collect()
}

#[test]
fn every_plugin_installs_and_passes_the_health_check() {
    let folder = tempfile::tempdir().unwrap();
    let plugins = plugins();
    assert!(!plugins.is_empty());
    for path in plugins {
        let plugin = Plugin::read(&path).unwrap();
        assert!(!plugin.skills.is_empty(), "{} ships no skill", plugin.name);
        install_in_workspace(&plugin, folder.path(), false).unwrap();
    }
    assert_eq!(check_workspace(folder.path()), []);
}

/// A skill is copied on its own, so a link out of its folder leads nowhere.
#[test]
fn skills_link_only_to_their_own_files() {
    for path in plugins() {
        for skill in std::fs::read_dir(path.join("skills")).unwrap() {
            check_links(&skill.unwrap().path());
        }
    }
}

fn check_links(folder: &Path) {
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            check_links(&path);
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        for target in text.split("](").skip(1).filter_map(|rest| rest.split(')').next()) {
            if target.starts_with("https://") {
                continue;
            }
            assert!(!target.contains(".."), "{}: {target} leaves the skill", path.display());
            assert!(folder.join(target).is_file(), "{}: no {target}", path.display());
        }
    }
}
