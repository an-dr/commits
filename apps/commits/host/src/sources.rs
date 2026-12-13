//! Read-only repository source files, with a last-good cache per file.
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

pub struct SourcesReader {
    directory: Option<PathBuf>,
    cache: BTreeMap<PathBuf, Value>,
}

impl Default for SourcesReader {
    fn default() -> Self {
        Self {
            directory: std::env::var_os("COMMITS_SOURCES_DIR")
                .map(PathBuf::from)
                .or_else(|| dirs::home_dir().map(|home| home.join(".commits/sources"))),
            cache: BTreeMap::new(),
        }
    }
}

impl SourcesReader {
    #[cfg(test)]
    pub fn with_directory(directory: PathBuf) -> Self {
        Self {
            directory: Some(directory),
            cache: BTreeMap::new(),
        }
    }

    pub fn read(&mut self) -> Vec<Value> {
        let files: Vec<PathBuf> = self
            .directory
            .as_ref()
            .and_then(|directory| std::fs::read_dir(directory).ok())
            .into_iter()
            .flatten()
            .filter_map(|entry| entry.ok().map(|entry| entry.path()))
            .filter(|path| {
                path.extension().is_some_and(|ext| ext == "json")
                    && path
                        .file_stem()
                        .and_then(|stem| stem.to_str())
                        .is_some_and(|stem| {
                            !stem.is_empty()
                                && stem.bytes().all(|byte| {
                                    byte.is_ascii_lowercase()
                                        || byte.is_ascii_digit()
                                        || byte == b'-'
                                })
                        })
            })
            .collect();
        let present: HashSet<_> = files.iter().cloned().collect();
        self.cache.retain(|path, _| present.contains(path));
        for path in files {
            let value = std::fs::read(&path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
            if value
                .as_ref()
                .and_then(|value| value["version"].as_u64())
                .is_some_and(|version| version > 1)
            {
                self.cache.remove(&path);
            } else if let Some(source) = value.as_ref().and_then(parse_source) {
                self.cache.insert(path, source);
            }
        }
        self.cache
            .values()
            .map(|source| {
                let mut source = source.clone();
                if let Some(repositories) = source["repositories"].as_array_mut() {
                    for repository in repositories {
                        repository["available"] = json!(repository["path"]
                            .as_str()
                            .is_some_and(|path| Path::new(path).is_dir()));
                    }
                }
                source
            })
            .collect()
    }
}

fn parse_source(value: &Value) -> Option<Value> {
    if value["version"].as_u64()? != 1 {
        return None;
    }
    let name = value["name"].as_str()?;
    let mut repositories = Vec::new();
    for entry in value["repositories"].as_array()? {
        let path = entry["path"].as_str()?;
        if !Path::new(path).is_absolute() {
            return None;
        }
        let group = match entry.get("group") {
            Some(group) => Some(group.as_str()?),
            None => None,
        };
        let favorite = match entry.get("favorite") {
            Some(favorite) => favorite.as_bool()?,
            None => false,
        };
        repositories.push(
            json!({ "name": entry["name"].as_str()?, "path": path, "group": group, "favorite": favorite }),
        );
    }
    Some(json!({ "name": name, "repositories": repositories }))
}

#[cfg(test)]
mod tests {
    use super::SourcesReader;

    #[test]
    fn reads_valid_sources_and_keeps_last_good_on_parse_error() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        let file = temp.path().join("dev-panel.json");
        let payload = serde_json::json!({
            "version": 1,
            "name": "DevPanel",
            "repositories": [{ "name": "Demo", "path": repo }]
        });
        std::fs::write(&file, serde_json::to_vec(&payload).unwrap()).unwrap();

        let mut reader = SourcesReader::with_directory(temp.path().to_path_buf());
        let first = reader.read();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0]["repositories"][0]["available"], true);

        std::fs::write(&file, b"{not json").unwrap();
        let second = reader.read();
        assert_eq!(second.len(), 1);
    }
}
