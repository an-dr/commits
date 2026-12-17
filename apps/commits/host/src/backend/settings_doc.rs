//! Standalone settings document validation, v1/v2/v3 migration, and defaults.
//! Mirrors `apps/commits/web/src/settings-schema.ts`.

use serde_json::{json, Map, Value};

const SHARED_PREFIX: &str = "commits.";
const VSCODE_PREFIX: &str = "commits.vsc.";
const LEGACY_VSCODE_PREFIX: &str = "commits-vsc.";
const LEGACY_PREFIX: &str = "an-dr-com-mit-s.";
pub const TOOLS_KEY: &str = "external-tools.tools";
pub const MAX_TOOLS: usize = 5;

const VSCODE_ONLY_KEYS: &[&str] = &[
    "scmButtons.fetch",
    "scmButtons.pull",
    "scmButtons.push",
    "dateType",
    "maxDepthOfRepoSearch",
    "showStatusBarItem",
    "statusBarIconOnly",
    "showUncommittedChanges",
    "blame.inlineMessageEnabled",
    "inlineBlame.enabled",
    "blame.inlineMessageFormat",
    "blame.inlineMessageNoCommit",
    "blame.inlineMessageMargin",
    "blame.currentUserAlias",
    "blame.ignoreWhitespace",
    "blame.delayBlame",
    "blame.maxLineCount",
    "blame.extendedHoverInformation",
    "blame.detectMoveOrCopyFromOtherFiles",
    "logLevel",
    "statusBarItem.dirtyIndicator",
];

fn is_vscode_only(name: &str) -> bool {
    VSCODE_ONLY_KEYS.contains(&name)
}

fn default_core_settings() -> Map<String, Value> {
    let mut map = Map::new();
    let mut insert = |name: &str, value: Value| {
        let prefix = if is_vscode_only(name) {
            VSCODE_PREFIX
        } else {
            SHARED_PREFIX
        };
        map.insert(format!("{prefix}{name}"), value);
    };
    insert("scmButtons.fetch", json!(true));
    insert("scmButtons.pull", json!(true));
    insert("scmButtons.push", json!(true));
    insert("repository.commits.committedVisual", json!("Avatar"));
    insert(
        "repository.commits.avatar.mode",
        json!("Auto (Fetched then Pattern)"),
    );
    insert("repository.commits.avatar.size", json!("Normal"));
    insert("repository.commits.avatar.shape", json!("Circle"));
    insert("dateType", json!("Author Date"));
    insert("fetchAvatars", json!(true));
    insert(
        "graphColours",
        json!(["#6ba2f2", "#ca3a7d", "#f3b33e", "#61aea6", "#ac70f7"]),
    );
    insert("graphStyle", json!("rounded"));
    insert("initialLoadCommits", json!(300));
    insert("loadMoreCommits", json!(100));
    insert("maxDepthOfRepoSearch", json!(0));
    insert("showCurrentBranchByDefault", json!(false));
    insert("showStatusBarItem", json!(true));
    insert("statusBarIconOnly", json!(true));
    insert("showUncommittedChanges", json!(true));
    insert("blame.inlineMessageEnabled", json!(false));
    insert("inlineBlame.enabled", json!(false));
    insert(
        "blame.inlineMessageFormat",
        json!("Blame ${author.name} (${time.ago})"),
    );
    insert("blame.inlineMessageNoCommit", json!("Not Committed Yet"));
    insert("blame.inlineMessageMargin", json!(2));
    insert("blame.currentUserAlias", json!(""));
    insert("blame.ignoreWhitespace", json!(false));
    insert("blame.delayBlame", json!(0));
    insert("blame.maxLineCount", json!(16_384));
    insert("blame.extendedHoverInformation", json!("off"));
    insert("blame.detectMoveOrCopyFromOtherFiles", json!(0));
    insert("logLevel", json!("Info"));
    insert("statusBarItem.dirtyIndicator", json!("+N -M"));
    insert("branchPanel.groupsFirst", json!(true));
    insert("commitPanel.autoTabHeight", json!(480));
    insert("experimental.newGraphVisual", json!(false));
    insert("branchPanel.flattenSingleChildGroups", json!(true));
    insert("dialog.repoInProgress.confirmAbort", json!(true));
    insert("uiDensity", json!("Normal"));
    insert(
        "repository.commits.columnVisibility",
        json!({ "Diff": true, "Committed": true, "ID": true }),
    );
    insert("repository.commits.diffDisplay", json!("Size"));
    insert("repository.commits.diffSize.smallToMedium", json!(100));
    insert("repository.commits.diffSize.mediumToLarge", json!(400));
    insert("repository.commits.diffSize.largeToXl", json!(1000));
    insert("keyboardShortcut.refresh", json!("CTRL/CMD + R"));
    map
}

fn default_vs_code_tool() -> Value {
    json!({
        "name": "VS Code",
        "command": "code",
        "openArgs": ["{repo}"],
        "diffArgs": ["--diff", "{left}", "{right}"]
    })
}

fn default_app_settings() -> Map<String, Value> {
    let mut map = Map::new();
    map.insert("mode".into(), json!("system"));
    map.insert("lightTheme".into(), json!("paper"));
    map.insert("darkTheme".into(), json!("graphite"));
    map.insert("timeFormat".into(), json!("system"));
    map.insert("updateManifestUrl".into(), json!(""));
    map.insert("navigationMaxCommits".into(), json!(2000));
    map.insert(TOOLS_KEY.into(), json!([default_vs_code_tool()]));
    map
}

pub fn default_settings() -> Value {
    json!({
        "version": 3,
        "core": Value::Object(default_core_settings()),
        "app": Value::Object(default_app_settings()),
    })
}

pub fn parse_settings(bytes: &[u8]) -> Value {
    if bytes.is_empty() {
        return default_settings();
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(value) => validate_settings(&value),
        Err(_) => default_settings(),
    }
}

pub fn validate_settings(candidate: &Value) -> Value {
    let value = candidate
        .as_object()
        .and_then(|obj| obj.get("settings").filter(|s| s.is_object()))
        .unwrap_or(candidate);
    let Some(obj) = value.as_object() else {
        return default_settings();
    };
    let version = obj.get("version").and_then(Value::as_u64);
    if version == Some(1) {
        return migrate_v1(obj);
    }
    if version != Some(2) && version != Some(3) {
        return default_settings();
    }
    let (Some(raw_core), Some(raw_app)) = (
        obj.get("core").and_then(Value::as_object),
        obj.get("app").and_then(Value::as_object),
    ) else {
        return default_settings();
    };

    let stored = if version == Some(2) {
        rename_legacy_keys(raw_core)
    } else {
        rename_legacy_vscode_keys(raw_core)
    };

    let defaults = default_core_settings();
    let mut core = stored.clone();
    for (key, default_val) in defaults {
        let valid = stored
            .get(&key)
            .is_some_and(|val| validates_core_value(&key, val, &default_val));
        if valid {
            if let Some(val) = stored.get(&key) {
                core.insert(key, val.clone());
            }
        } else {
            core.insert(key, default_val);
        }
    }

    let mut app = raw_app.clone();
    let mode = match raw_app.get("mode").and_then(Value::as_str) {
        Some("light") => "light",
        Some("dark") => "dark",
        _ => "system",
    };
    let light_theme = raw_app
        .get("lightTheme")
        .and_then(Value::as_str)
        .unwrap_or("paper");
    let dark_theme = raw_app
        .get("darkTheme")
        .and_then(Value::as_str)
        .unwrap_or("graphite");
    let time_format = match raw_app.get("timeFormat").and_then(Value::as_str) {
        Some("12h") => "12h",
        Some("24h") => "24h",
        _ => "system",
    };
    let update_manifest_url = raw_app
        .get("updateManifestUrl")
        .and_then(Value::as_str)
        .unwrap_or("");
    let nav_max = raw_app
        .get("navigationMaxCommits")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 1.0)
        .map(|n| n.floor() as u64)
        .unwrap_or(2000);

    let tools = match raw_app.get(TOOLS_KEY).or_else(|| raw_app.get("tools")) {
        Some(raw_tools) => validate_tools(raw_tools),
        None => vec![default_vs_code_tool()],
    };

    app.insert("mode".into(), json!(mode));
    app.insert("lightTheme".into(), json!(light_theme));
    app.insert("darkTheme".into(), json!(dark_theme));
    app.insert("timeFormat".into(), json!(time_format));
    app.insert("updateManifestUrl".into(), json!(update_manifest_url));
    app.insert("navigationMaxCommits".into(), json!(nav_max));
    app.insert(TOOLS_KEY.into(), Value::Array(tools));

    json!({
        "version": 3,
        "core": Value::Object(core),
        "app": Value::Object(app),
    })
}

pub fn navigation_max_commits(settings: &Value) -> usize {
    settings
        .get("app")
        .and_then(|app| app.get("navigationMaxCommits"))
        .and_then(Value::as_u64)
        .unwrap_or(2000) as usize
}

fn validate_tools(value: &Value) -> Vec<Value> {
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in items {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let Some(command) = obj.get("command").and_then(Value::as_str) else {
            continue;
        };
        if command.is_empty() {
            continue;
        }
        let name = obj
            .get("name")
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty())
            .unwrap_or(command);
        let open_args = string_array(obj.get("openArgs"));
        let diff_args = string_array(obj.get("diffArgs"));
        out.push(json!({
            "name": name,
            "command": command,
            "openArgs": open_args,
            "diffArgs": diff_args,
        }));
        if out.len() >= MAX_TOOLS {
            break;
        }
    }
    out
}

fn string_array(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn rename_legacy_keys(core: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (key, value) in core {
        if let Some(name) = key.strip_prefix(LEGACY_PREFIX) {
            let prefix = if is_vscode_only(name) {
                VSCODE_PREFIX
            } else {
                SHARED_PREFIX
            };
            out.insert(format!("{prefix}{name}"), value.clone());
        } else if let Some(name) = key.strip_prefix(LEGACY_VSCODE_PREFIX) {
            out.insert(format!("{VSCODE_PREFIX}{name}"), value.clone());
        } else {
            out.insert(key.clone(), value.clone());
        }
    }
    out
}

fn rename_legacy_vscode_keys(core: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (key, value) in core {
        if let Some(name) = key.strip_prefix(LEGACY_VSCODE_PREFIX) {
            let next_key = format!("{VSCODE_PREFIX}{name}");
            if !core.contains_key(&next_key) {
                out.insert(next_key, value.clone());
            }
        } else {
            out.insert(key.clone(), value.clone());
        }
    }
    out
}

fn migrate_v1(obj: &Map<String, Value>) -> Value {
    let mut core = default_core_settings();
    if let Some(limit) = obj
        .get("commitLimit")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite())
    {
        core.insert(format!("{SHARED_PREFIX}initialLoadCommits"), json!(limit));
    }
    let mut app = default_app_settings();
    if let Some(theme) = obj.get("theme").and_then(Value::as_str) {
        if matches!(theme, "light" | "dark" | "system") {
            app.insert("mode".into(), json!(theme));
        }
    }
    json!({
        "version": 3,
        "core": Value::Object(core),
        "app": Value::Object(app),
    })
}

fn validates_core_value(key: &str, value: &Value, default_val: &Value) -> bool {
    if key.ends_with("graphColours") {
        return value.as_array().is_some_and(|arr| {
            arr.iter()
                .all(|item| item.as_str().is_some_and(is_valid_colour))
        });
    }
    if key.ends_with("columnVisibility") {
        return value.as_object().is_some_and(|map| {
            map.iter()
                .all(|(k, v)| (k == "Diff" || k == "Committed" || k == "ID") && v.is_boolean())
        });
    }
    match default_val {
        Value::Bool(_) => value.is_boolean(),
        Value::Number(_) => value.as_f64().is_some_and(f64::is_finite),
        Value::String(_) => value.is_string(),
        _ => true,
    }
}

fn is_valid_colour(raw: &str) -> bool {
    let s = raw.trim();
    if let Some(hex) = s.strip_prefix('#') {
        return (hex.len() == 6 || hex.len() == 8) && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    if let Some(inner) = s
        .strip_prefix("rgb")
        .and_then(|r| r.strip_prefix('a').or(Some(r)))
        .map(str::trim_start)
        .and_then(|r| r.strip_prefix('('))
        .and_then(|r| r.strip_suffix(')'))
    {
        let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
        return parts.len() == 3
            && parts
                .iter()
                .all(|p| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit()));
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_v2_legacy_keys_and_preserves_unknown() {
        let v2 = json!({
            "version": 2,
            "core": {
                "an-dr-com-mit-s.initialLoadCommits": 500,
                "an-dr-com-mit-s.logLevel": "Debug",
                "an-dr-com-mit-s.futureKey": "keep"
            },
            "app": { "mode": "dark" }
        });
        let validated = validate_settings(&v2);
        assert_eq!(validated["version"], 3);
        assert_eq!(validated["core"]["commits.initialLoadCommits"], 500);
        assert_eq!(validated["core"]["commits.vsc.logLevel"], "Debug");
        assert_eq!(validated["core"]["commits.futureKey"], "keep");
        assert_eq!(validated["app"]["mode"], "dark");
    }
}
