//! Tracks open repositories with normalized path deduplication.

use std::collections::HashMap;

#[derive(Default)]
pub struct RepositoryManager {
    external: HashMap<String, String>,
}

impl RepositoryManager {
    pub fn add_external(&mut self, path: &str) -> Option<String> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return None;
        }
        let key = normalize_key(trimmed);
        self.external.insert(key, trimmed.to_string());
        Some(trimmed.to_string())
    }

    pub fn replace_external(&mut self, paths: &[String]) {
        self.external.clear();
        for path in paths {
            self.add_external(path);
        }
    }

    pub fn all(&self) -> Vec<String> {
        let mut values: Vec<String> = self.external.values().cloned().collect();
        values.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| a.cmp(b)));
        values
    }
}

pub fn normalize_key(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}
