//! The AI skills this version ships, offered by the Install window.

use std::path::{Path, PathBuf};

use bones_kernel::ai::Setup;

/// Folder beside the executable, staged by `xtask/src/dist.rs`.
const FOLDER: &str = "agent-plugins";

/// Stands in for the home folder AI tools keep their skills in, so that the
/// window can be tried without changing them (Docs: Releasing the desktop app).
const HOME_VARIABLE: &str = "COMMITS_AI_HOME";

pub fn setup() -> Setup {
    let folder = std::env::current_exe()
        .ok()
        .and_then(|path| Some(path.parent()?.join(FOLDER)))
        .unwrap_or_else(|| PathBuf::from(FOLDER));
    let setup = offered(&folder);
    match std::env::var_os(HOME_VARIABLE) {
        Some(home) if !home.is_empty() => setup.home(home),
        _ => setup,
    }
}

/// Every staged plugin, by name. A build that was not staged has none.
fn offered(folder: &Path) -> Setup {
    let mut plugins: Vec<PathBuf> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| path.is_dir())
        .collect();
    plugins.sort();
    plugins.into_iter().fold(Setup::new(), Setup::plugin)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bones_kernel::ai::{Request, Response};

    #[test]
    fn offers_what_was_staged() {
        let temp = tempfile::tempdir().unwrap();
        for name in ["two", "one"] {
            let plugin = temp.path().join(name);
            std::fs::create_dir_all(plugin.join("skills")).unwrap();
            std::fs::write(
                plugin.join("plugin.json"),
                format!(r#"{{"name":"{name}","version":"1.0.0","description":"d"}}"#),
            )
            .unwrap();
        }

        let setup = offered(temp.path()).home(temp.path());

        let Response::Description(description) = setup.perform(&Request::Describe {}) else {
            panic!("the plugins could not be read");
        };
        let names: Vec<_> = description
            .plugins
            .iter()
            .map(|plugin| &plugin.name)
            .collect();
        assert_eq!(names, ["one", "two"]);
    }
}
