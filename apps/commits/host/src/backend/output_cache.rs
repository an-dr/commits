//! Keeps what Git printed until the repository changes, so that switching
//! between branches does not walk the history again.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

/// Two for each of the 24 last combinations of branches and limits.
const MAX_OUTPUTS: usize = 48;
/// For each repository. A hundred thousand commits take about 20 MB.
const MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Default)]
struct Outputs {
    /// Grows with every change, so what was read before one is never stored after it.
    generation: u64,
    /// Arguments and output, the least recently used first.
    kept: VecDeque<(Vec<String>, String)>,
}

#[derive(Default)]
pub struct OutputCache {
    repositories: Mutex<HashMap<String, Outputs>>,
}

impl OutputCache {
    /// The output of a command, from the cache or from `run`. An error of `run`
    /// is returned and not kept.
    pub fn get_or_run<E>(&self, repo: &str, args: &[String], run: impl FnOnce() -> Result<String, E>) -> Result<String, E> {
        let generation = {
            let mut repositories = self.repositories.lock().unwrap();
            let outputs = repositories.entry(repo.to_string()).or_default();
            if let Some(index) = outputs.kept.iter().position(|(kept, _)| kept == args) {
                let entry = outputs.kept.remove(index).expect("an index that was just found");
                let output = entry.1.clone();
                outputs.kept.push_back(entry);
                return Ok(output);
            }
            outputs.generation
        };
        let output = run()?;
        let mut repositories = self.repositories.lock().unwrap();
        let outputs = repositories.entry(repo.to_string()).or_default();
        if outputs.generation == generation {
            outputs.kept.retain(|(kept, _)| kept != args);
            outputs.kept.push_back((args.to_vec(), output.clone()));
            let mut bytes: usize = outputs.kept.iter().map(|(_, output)| output.len()).sum();
            while outputs.kept.len() > MAX_OUTPUTS || bytes > MAX_BYTES {
                bytes -= outputs.kept.pop_front().map_or(0, |(_, output)| output.len());
            }
        }
        Ok(output)
    }

    /// Forgets everything about a repository that changed.
    pub fn invalidate(&self, repo: &str) {
        let mut repositories = self.repositories.lock().unwrap();
        let outputs = repositories.entry(repo.to_string()).or_default();
        outputs.generation += 1;
        outputs.kept.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(cache: &OutputCache, args: &str, printed: &str) -> String {
        cache.get_or_run("/r", &[args.to_string()], || Ok::<_, ()>(printed.to_string())).unwrap()
    }

    #[test]
    fn an_output_is_kept_until_the_repository_changes() {
        let cache = OutputCache::default();
        assert_eq!(ask(&cache, "log", "one"), "one");
        assert_eq!(ask(&cache, "log", "two"), "one");
        assert_eq!(ask(&cache, "refs", "two"), "two");
        cache.invalidate("/other");
        assert_eq!(ask(&cache, "log", "two"), "one");
        cache.invalidate("/r");
        assert_eq!(ask(&cache, "log", "two"), "two");
    }

    #[test]
    fn an_output_from_before_a_change_and_a_failure_are_not_kept() {
        let cache = OutputCache::default();
        let args = ["log".to_string()];
        let old = cache.get_or_run("/r", &args, || {
            cache.invalidate("/r");
            Ok::<_, ()>("old".to_string())
        });
        assert_eq!(old, Ok("old".to_string()));
        assert_eq!(cache.get_or_run("/r", &args, || Err("failed")), Err("failed"));
        assert_eq!(ask(&cache, "log", "new"), "new");
    }

    #[test]
    fn the_least_recently_used_output_goes_first() {
        let cache = OutputCache::default();
        for index in 0..MAX_OUTPUTS {
            ask(&cache, &index.to_string(), "old");
        }
        ask(&cache, "0", "new");
        ask(&cache, "one more", "old");
        assert_eq!((ask(&cache, "0", "new"), ask(&cache, "1", "new")), ("old".to_string(), "new".to_string()));

        ask(&cache, "large", &"x".repeat(MAX_BYTES));
        assert_eq!((ask(&cache, "large", "new").len(), ask(&cache, "0", "new")), (MAX_BYTES, "new".to_string()));
    }
}
