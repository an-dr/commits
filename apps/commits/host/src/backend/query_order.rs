//! Decides whether an answer is still wanted when it arrives.

use std::collections::HashMap;

use serde_json::Value;

/// The page shows one of these at a time and does not say which it waits for,
/// so an answer that a newer request overtook is dropped.
const NEWEST_ONLY: [&str; 3] = ["commitComparison", "fullDiffContent", "repoInProgress"];

#[derive(Default)]
pub struct QueryOrder {
    last: u64,
    newest: HashMap<&'static str, u64>,
}

impl QueryOrder {
    /// Counts a query that is about to run, and returns its number.
    pub fn next(&mut self, message: &Value) -> u64 {
        self.last += 1;
        if let Some(kind) = newest_only(message) {
            self.newest.insert(kind, self.last);
        }
        self.last
    }

    /// Whether the page still waits for the reply to query number `request`,
    /// read from `repo` while `current` is the open repository.
    pub fn is_wanted(&self, request: u64, reply: &Value, repo: &str, current: &str) -> bool {
        let overtaken = newest_only(reply).is_some_and(|kind| self.newest.get(kind) != Some(&request));
        // Its Continue and Abort would act on the open repository.
        let of_another = reply["command"] == "repoInProgress" && repo != current;
        !overtaken && !of_another
    }
}

fn newest_only(message: &Value) -> Option<&'static str> {
    NEWEST_ONLY.into_iter().find(|kind| message["command"] == *kind)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_newest_answer_of_a_kind_is_wanted() {
        for kind in NEWEST_ONLY {
            let message = json!({ "command": kind });
            let mut order = QueryOrder::default();
            let first = order.next(&message);
            assert!(order.is_wanted(first, &message, "a", "a"));
            let second = order.next(&message);
            let other = order.next(&json!({ "command": "loadCommits" }));
            assert!(!order.is_wanted(first, &message, "a", "a"), "{kind}");
            assert!(order.is_wanted(second, &message, "a", "a"), "{kind}");
            assert_ne!(second, other);
        }
    }

    #[test]
    fn every_answer_of_another_kind_is_wanted() {
        let message = json!({ "command": "commitDetails" });
        let mut order = QueryOrder::default();
        let (first, second) = (order.next(&message), order.next(&message));
        assert!(order.is_wanted(first, &message, "a", "a") && order.is_wanted(second, &message, "a", "b"));
    }

    #[test]
    fn a_stopped_operation_of_another_repository_is_not_shown() {
        let message = json!({ "command": "repoInProgress" });
        let mut order = QueryOrder::default();
        let request = order.next(&message);
        assert!(!order.is_wanted(request, &message, "a", "b"));
    }
}
