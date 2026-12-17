//! Keeping the AI skills an earlier version installed in step with this one.

use serde_json::{json, Value};

/// Asks how every present AI tool stands against the shipped plugins.
pub const INSPECT: &str = r#"{"action":"inspect"}"#;

/// The installs that bring outdated and renamed skills up to date, from the
/// answer to [`INSPECT`]. A tool without any of a plugin's skills gets none:
/// only the user adds skills to a tool. Nor is the open repository updated,
/// whose skills are its files and its user's to change.
pub fn requests(answer: &Value) -> Vec<Value> {
    outcomes(answer)
        .iter()
        .filter(|outcome| outcome["target"] != "workspace")
        .filter(|outcome| {
            ["skills", "servers"]
                .iter()
                .filter_map(|part| outcome[part].as_array())
                .flatten()
                .any(|item| {
                    matches!(
                        item["state"].as_str(),
                        Some("outdated" | "renamed" | "withdrawn")
                    )
                })
        })
        .map(|outcome| {
            json!({
                "action": "install",
                "plugins": [outcome["plugin"]],
                "targets": [outcome["target"]],
                "method": "copy",
            })
        })
        .collect()
}

/// What an answer says went wrong, for the log.
pub fn errors(answer: &Value) -> Vec<String> {
    let whole = answer["error"].as_str().map(String::from);
    let parts = outcomes(answer).iter().filter_map(|outcome| {
        let error = outcome["error"].as_str()?;
        Some(format!(
            "{} in {}: {error}",
            outcome["plugin"].as_str().unwrap_or_default(),
            outcome["target"].as_str().unwrap_or_default(),
        ))
    });
    whole.into_iter().chain(parts).collect()
}

fn outcomes(answer: &Value) -> &[Value] {
    ["installed", "changed"]
        .iter()
        .find_map(|kind| answer[kind].as_array())
        .map_or(&[], Vec::as_slice)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bones_kernel::ai::Setup;
    use std::path::Path;

    fn write_plugin(root: &Path, text: &str) {
        let skill = root.join("skills/greet");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(
            root.join("plugin.json"),
            r#"{"name":"demo","version":"1.0.0","description":"d"}"#,
        )
        .unwrap();
        std::fs::write(
            skill.join("SKILL.md"),
            format!("---\nname: greet\ndescription: Greets.\n---\n\n{text}\n"),
        )
        .unwrap();
    }

    fn perform(setup: &Setup, request: &str) -> Value {
        serde_json::from_str(&setup.perform_json(request).to_json()).unwrap()
    }

    #[test]
    fn updates_only_the_tools_that_have_the_skill() {
        let temp = tempfile::tempdir().unwrap();
        let (plugin, home) = (temp.path().join("demo"), temp.path().join("home"));
        write_plugin(&plugin, "Old.");
        for tool in [".claude", ".codex"] {
            std::fs::create_dir_all(home.join(tool)).unwrap();
        }
        let setup = Setup::new().plugin(&plugin).home(&home);
        assert!(requests(&perform(&setup, INSPECT)).is_empty());
        perform(
            &setup,
            r#"{"action":"install","plugins":["demo"],"targets":["claude"]}"#,
        );
        assert!(requests(&perform(&setup, INSPECT)).is_empty());

        write_plugin(&plugin, "New.");
        let updates = requests(&perform(&setup, INSPECT));
        assert_eq!(updates.len(), 1);
        perform(&setup, &updates[0].to_string());

        let skill = std::fs::read_to_string(home.join(".claude/skills/greet/SKILL.md")).unwrap();
        assert!(skill.contains("New."));
        assert!(!home.join(".codex/skills").exists());
    }

    #[test]
    fn keeps_a_skill_the_user_edited() {
        let temp = tempfile::tempdir().unwrap();
        let (plugin, home) = (temp.path().join("demo"), temp.path().join("home"));
        write_plugin(&plugin, "Old.");
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        let setup = Setup::new().plugin(&plugin).home(&home);
        perform(
            &setup,
            r#"{"action":"install","plugins":["demo"],"targets":["claude"]}"#,
        );
        std::fs::write(home.join(".claude/skills/greet/SKILL.md"), "mine").unwrap();
        write_plugin(&plugin, "New.");

        assert!(requests(&perform(&setup, INSPECT)).is_empty());
    }

    #[test]
    fn leaves_the_open_repository_alone() {
        let temp = tempfile::tempdir().unwrap();
        let (plugin, home) = (temp.path().join("demo"), temp.path().join("home"));
        let workspace = temp.path().join("repository");
        write_plugin(&plugin, "Old.");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&workspace).unwrap();
        let setup = Setup::new()
            .plugin(&plugin)
            .home(&home)
            .workspace(&workspace);
        perform(
            &setup,
            r#"{"action":"install","plugins":["demo"],"targets":["workspace"]}"#,
        );
        write_plugin(&plugin, "New.");

        let answer = perform(&setup, INSPECT);

        assert_eq!(answer["installed"][0]["skills"][0]["state"], "outdated");
        assert!(requests(&answer).is_empty());
    }

    #[test]
    fn names_what_failed() {
        let answer = json!({"changed": [
            {"plugin": "demo", "target": "claude", "skills": [], "servers": [], "error": "full"},
            {"plugin": "demo", "target": "codex", "skills": [], "servers": []},
        ]});
        assert_eq!(errors(&answer), ["demo in claude: full"]);
        assert_eq!(errors(&json!({"error": "stopped"})), ["stopped"]);
    }
}
