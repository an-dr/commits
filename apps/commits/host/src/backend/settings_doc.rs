//! The desktop app's settings document: its defaults, validation, and migration
//! from versions 1 to 3. The settings themselves are listed in one file that the
//! extension reads too. Docs: Settings

use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::{json, Map, Value};

const SHARED_PREFIX: &str = "commits.";
const VSCODE_PREFIX: &str = "commits.vsc.";
const LEGACY_VSCODE_PREFIX: &str = "commits-vsc.";
/// The prefix of every key in a version 2 document.
const LEGACY_PREFIX: &str = "an-dr-com-mit-s.";
pub const TOOLS_KEY: &str = "external-tools.tools";
pub const MAX_TOOLS: usize = 5;

#[derive(Deserialize)]
struct Catalogue {
    core: Vec<Setting>,
    /// The defaults of what only the desktop app has.
    app: Map<String, Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Setting {
    name: String,
    #[serde(default)]
    vscode_only: bool,
    kind: Kind,
    default: Value,
    options: Option<Vec<Value>>,
    /// The value is a whole number, and at least this.
    minimum: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Boolean,
    Number,
    String,
    Colours,
    Columns,
}

static CATALOGUE: LazyLock<Catalogue> = LazyLock::new(|| {
    let file = include_str!("../../../../../packages/core-protocol/src/settings.json");
    serde_json::from_str(file).expect("settings.json lists the settings")
});

impl Setting {
    fn key(&self) -> String {
        let prefix = if self.vscode_only { VSCODE_PREFIX } else { SHARED_PREFIX };
        format!("{prefix}{}", self.name)
    }

    fn accepts(&self, value: &Value) -> bool {
        if let Some(options) = &self.options {
            return options.contains(value);
        }
        match self.kind {
            Kind::Boolean => value.is_boolean(),
            Kind::Number => match self.minimum {
                Some(minimum) => value.as_u64().is_some_and(|number| number >= minimum),
                None => value.is_number(),
            },
            Kind::String => value.is_string(),
            Kind::Colours => value.as_array().is_some_and(|colours| {
                colours.iter().all(|colour| colour.as_str().is_some_and(is_valid_colour))
            }),
            // The default names every column there is.
            Kind::Columns => value.as_object().is_some_and(|columns| {
                columns.iter().all(|(name, shown)| self.default.get(name).is_some() && shown.is_boolean())
            }),
        }
    }
}

fn default_core_settings() -> Map<String, Value> {
    CATALOGUE.core.iter().map(|setting| (setting.key(), setting.default.clone())).collect()
}

pub fn default_settings() -> Value {
    document(default_core_settings(), CATALOGUE.app.clone())
}

fn document(core: Map<String, Value>, app: Map<String, Value>) -> Value {
    json!({ "version": 3, "core": core, "app": app })
}

pub fn parse_settings(bytes: &[u8]) -> Value {
    serde_json::from_slice(bytes).map_or_else(|_| default_settings(), |value| validate_settings(&value))
}

/// Migrates an older document, and replaces each value that is not valid with
/// its default. Keys this version does not know are kept.
pub fn validate_settings(candidate: &Value) -> Value {
    let value = candidate.get("settings").filter(|settings| settings.is_object()).unwrap_or(candidate);
    let version = value["version"].as_u64();
    if version == Some(1) {
        return migrate_v1(value);
    }
    let (Some(2 | 3), Some(core), Some(app)) = (version, value["core"].as_object(), value["app"].as_object()) else {
        return default_settings();
    };
    let mut core = rename_old_keys(core);
    for setting in &CATALOGUE.core {
        let key = setting.key();
        if !core.get(&key).is_some_and(|value| setting.accepts(value)) {
            core.insert(key, setting.default.clone());
        }
    }
    document(core, validate_app(app))
}

fn validate_app(stored: &Map<String, Value>) -> Map<String, Value> {
    let mut app = stored.clone();
    let mut check = |key: &str, valid: &dyn Fn(&Value) -> bool| {
        if !stored.get(key).is_some_and(valid) {
            app.insert(key.into(), CATALOGUE.app[key].clone());
        }
    };
    check("mode", &|value| ["system", "light", "dark"].iter().any(|mode| value == mode));
    check("timeFormat", &|value| ["system", "12h", "24h"].iter().any(|format| value == format));
    for text in ["lightTheme", "darkTheme", "updateManifestUrl"] {
        check(text, &Value::is_string);
    }
    check("navigationMaxCommits", &|value| value.as_f64().is_some_and(|count| count >= 1.0));
    // Written by hand, it may have a fraction.
    let count = app["navigationMaxCommits"].as_f64().map_or(0, |count| count as u64);
    app.insert("navigationMaxCommits".into(), json!(count));
    // Without the key the document is older than the tools; an empty list is
    // the user's choice. `tools` was the key's first name.
    let tools = stored.get(TOOLS_KEY).or_else(|| stored.get("tools"));
    let tools = tools.map_or_else(|| CATALOGUE.app[TOOLS_KEY].clone(), |tools| validate_tools(tools).into());
    app.insert(TOOLS_KEY.into(), tools);
    app
}

pub fn navigation_max_commits(settings: &Value) -> usize {
    settings
        .get("app")
        .and_then(|app| app.get("navigationMaxCommits"))
        .and_then(Value::as_u64)
        .unwrap_or(2000) as usize
}

/// Keeps the tools that can be used. One mistyped tool does not cost the user the others.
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

/// Gives each setting the key it has today. Where the document has a value under
/// that key too, the newer key's value stays.
fn rename_old_keys(core: &Map<String, Value>) -> Map<String, Value> {
    let is_current = |key: &String| current_key(key) == *key;
    let mut renamed: Map<String, Value> =
        core.iter().filter(|(key, _)| is_current(key)).map(|(key, value)| (key.clone(), value.clone())).collect();
    // From the newest of the old prefixes to the oldest.
    for prefix in [VSCODE_PREFIX, LEGACY_VSCODE_PREFIX, LEGACY_PREFIX] {
        for (key, value) in core.iter().filter(|(key, _)| key.starts_with(prefix) && !is_current(key)) {
            renamed.entry(current_key(key)).or_insert_with(|| value.clone());
        }
    }
    renamed
}

fn current_key(key: &str) -> String {
    let setting = |name: &str| CATALOGUE.core.iter().find(|setting| setting.name == name);
    if let Some(name) = key.strip_prefix(LEGACY_PREFIX) {
        return setting(name).map_or_else(|| format!("{SHARED_PREFIX}{name}"), Setting::key);
    }
    if let Some(name) = key.strip_prefix(VSCODE_PREFIX).or_else(|| key.strip_prefix(LEGACY_VSCODE_PREFIX)) {
        return setting(name).map_or_else(|| format!("{VSCODE_PREFIX}{name}"), Setting::key);
    }
    key.to_string()
}

fn migrate_v1(old: &Value) -> Value {
    let mut core = default_core_settings();
    let limit = CATALOGUE.core.iter().find(|setting| setting.name == "initialLoadCommits");
    if let Some(limit) = limit.filter(|limit| limit.accepts(&old["commitLimit"])) {
        core.insert(limit.key(), old["commitLimit"].clone());
    }
    document(core, validate_app(&Map::from_iter([("mode".to_string(), old["theme"].clone())])))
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

    fn read(version: u8, core: Value, app: Value) -> Value {
        validate_settings(&json!({ "version": version, "core": core, "app": app }))
    }

    #[test]
    fn uses_defaults_for_what_is_no_settings_document() {
        let defaults = default_settings();
        assert_eq!(defaults["core"]["commits.loadMoreCommits"], 100);
        for bytes in ["", "not json", "[]", r#"{"version":4,"core":{},"app":{}}"#, r#"{"version":3,"core":{}}"#] {
            assert_eq!(parse_settings(bytes.as_bytes()), defaults, "{bytes}");
        }
        assert_eq!(read(3, json!({}), json!({})), defaults);
    }

    #[test]
    fn replaces_each_wrong_value_and_keeps_the_rest() {
        let settings = read(
            3,
            json!({
                "commits.graphStyle": "wavy",
                "commits.uiDensity": "Compact",
                "commits.graphColours": ["#fff"],
                "commits.repository.commits.columnVisibility": { "Diff": false, "Other": true },
                "commits.initialLoadCommits": "300",
                "commits.vsc.blame.detectMoveOrCopyFromOtherFiles": 4,
                "commits.futureSetting": { "a": 1 },
            }),
            json!({ "mode": "dusk", "darkTheme": "midnight", "navigationMaxCommits": 0, "future": 1 }),
        );
        let core = &settings["core"];
        assert_eq!(core["commits.graphStyle"], "rounded");
        assert_eq!(core["commits.uiDensity"], "Compact");
        assert_eq!(core["commits.graphColours"].as_array().unwrap().len(), 5);
        assert_eq!(core["commits.repository.commits.columnVisibility"]["Diff"], true);
        assert_eq!(core["commits.initialLoadCommits"], 300);
        assert_eq!(core["commits.vsc.blame.detectMoveOrCopyFromOtherFiles"], 0);
        assert_eq!(core["commits.futureSetting"], json!({ "a": 1 }));
        let app = &settings["app"];
        assert_eq!((&app["mode"], &app["darkTheme"]), (&json!("system"), &json!("midnight")));
        assert_eq!((&app["navigationMaxCommits"], &app["future"]), (&json!(2000), &json!(1)));
    }

    #[test]
    fn a_number_of_commits_is_whole_and_at_least_one() {
        for wrong in [json!(-1), json!(0), json!(0.5), json!("300")] {
            let settings = read(3, json!({ "commits.initialLoadCommits": wrong, "commits.loadMoreCommits": wrong }), json!({}));
            assert_eq!(settings["core"]["commits.initialLoadCommits"], 300);
            assert_eq!(settings["core"]["commits.loadMoreCommits"], 100);
            let old = validate_settings(&json!({ "version": 1, "commitLimit": wrong }));
            assert_eq!(old["core"]["commits.initialLoadCommits"], 300);
        }
        let settings = read(3, json!({ "commits.initialLoadCommits": 1 }), json!({}));
        assert_eq!(settings["core"]["commits.initialLoadCommits"], 1);
    }

    #[test]
    fn accepts_the_colours_that_the_extension_accepts() {
        for colour in ["#6ba2f2", "#6BA2F2ff", " rgb(1, 22,255)", "rgba (1,2,3)"] {
            assert!(is_valid_colour(colour), "{colour}");
        }
        for colour in ["red", "#12345", "rgb(1,2)", "rgb(1,2,3,4)", "rgb(1,2,1000)"] {
            assert!(!is_valid_colour(colour), "{colour}");
        }
    }

    #[test]
    fn moves_version_2_keys_and_keeps_the_unknown() {
        let settings = read(
            2,
            json!({
                "an-dr-com-mit-s.initialLoadCommits": 500,
                "an-dr-com-mit-s.logLevel": "Debug",
                "an-dr-com-mit-s.dateType": "Commit Date",
                "an-dr-com-mit-s.futureKey": "keep",
            }),
            json!({ "mode": "dark" }),
        );
        assert_eq!((&settings["version"], &settings["app"]["mode"]), (&json!(3), &json!("dark")));
        let core = &settings["core"];
        assert_eq!(core["commits.initialLoadCommits"], 500);
        assert_eq!(core["commits.vsc.logLevel"], "Debug");
        assert_eq!(core["commits.dateType"], "Commit Date");
        assert_eq!(core["commits.futureKey"], "keep");
        assert!(core.as_object().unwrap().keys().all(|key| !key.starts_with(LEGACY_PREFIX)));
    }

    #[test]
    fn moves_the_keys_of_settings_the_app_did_not_use_before() {
        let settings = read(
            3,
            json!({
                "commits-vsc.showStatusBarItem": false,
                "commits-vsc.logLevel": "Debug",
                "commits.vsc.logLevel": "Warning",
                "commits.vsc.dateType": "Commit Date",
                "commits-vsc.dateType": "Author Date",
                "commits.vsc.showUncommittedChanges": false,
                "commits.showUncommittedChanges": true,
            }),
            json!({}),
        );
        let core = &settings["core"];
        assert_eq!(core["commits.vsc.showStatusBarItem"], false);
        assert_eq!(core["commits.vsc.logLevel"], "Warning");
        assert_eq!(core["commits.dateType"], "Commit Date");
        assert_eq!(core["commits.showUncommittedChanges"], true);
        for old in ["commits-vsc.logLevel", "commits.vsc.dateType", "commits.vsc.showUncommittedChanges"] {
            assert_eq!(core.get(old), None, "{old}");
        }
    }

    #[test]
    fn migrates_version_1_from_either_place_it_was_kept_in() {
        let old = json!({ "version": 1, "commitLimit": 750, "includeRemotes": false, "theme": "light" });
        for candidate in [old.clone(), json!({ "settings": old, "state": { "recent": [] } })] {
            let settings = validate_settings(&candidate);
            assert_eq!(settings["version"], 3);
            assert_eq!(settings["core"]["commits.initialLoadCommits"], 750);
            assert_eq!(settings["app"]["mode"], "light");
        }
    }

    #[test]
    fn keeps_the_usable_tools_in_order() {
        let tools = |app: Value| read(3, json!({}), app)["app"][TOOLS_KEY].clone();
        assert_eq!(tools(json!({})), CATALOGUE.app[TOOLS_KEY]);
        assert_eq!(tools(json!({ TOOLS_KEY: [] })), json!([]));
        let kept = json!([
            { "name": "meld", "command": "meld", "openArgs": [], "diffArgs": [] },
            { "name": "K", "command": "kdiff3", "openArgs": [], "diffArgs": ["{left}", "{right}"] },
        ]);
        let written = json!([
            { "name": "No command" },
            { "command": "meld" },
            { "name": "K", "command": "kdiff3", "openArgs": "{repo}", "diffArgs": ["{left}", 7, "{right}"] },
            "not a tool",
        ]);
        assert_eq!(tools(json!({ "tools": written })), kept);
        let many = vec![json!({ "command": "a" }); MAX_TOOLS + 2];
        assert_eq!(tools(json!({ TOOLS_KEY: many })).as_array().unwrap().len(), MAX_TOOLS);
    }
}
