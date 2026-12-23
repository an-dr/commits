//! Review files in `.commits/` of a repository. The page writes and parses
//! them; here they are text. Docs: ADR-021, ADR-027

use serde::Deserialize;
use serde_json::{json, Value};

use crate::system::System;

/// Everything Commits keeps in a repository, ignored by Git.
const FOLDER: &str = ".commits";
/// Where Commits up to 2.6 kept the same files.
const OLD_FOLDER: &str = ".tmp-code-review";
const REVIEWS: &str = "reviews";
const EXPORTS: &str = "exports";
/// Written at the root of the repository, where agents look for it.
const AGENT_TODO: &str = "tmp-code-review-latest.md";
/// The page's guide for agents, kept next to the reviews it explains.
const AGENT_GUIDE: &str = "AGENTS.md";
const IGNORE: &str = ".gitignore";

/// The page's message.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewStore {
    #[serde(default)]
    request_id: Value,
    #[serde(flatten)]
    request: Request,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Request {
    List,
    Write { id: String, content: String },
    Delete { id: String },
    Export { file_name: String, content: String },
}

/// Does what the page asked for and returns the whole reply.
pub async fn review_store(system: System, asked: ReviewStore) -> Value {
    move_old_folder(&system).await;
    let (op, answer) = match asked.request {
        Request::List => ("list", list(&system).await.map(|files| json!({ "files": files }))),
        Request::Write { id, content } => ("write", write(&system, &id, content).await.map(|()| json!({}))),
        Request::Delete { id } => ("delete", delete(&system, &id).await.map(|()| json!({}))),
        Request::Export { file_name, content } => {
            ("export", export(&system, &file_name, content).await.map(|path| json!({ "path": path })))
        }
    };
    let (mut reply, error) = match answer {
        Ok(reply) => (reply, Value::Null),
        Err(error) => (json!({}), json!(error)),
    };
    reply["command"] = json!("reviewStore");
    reply["requestId"] = asked.request_id;
    reply["op"] = json!(op);
    reply["error"] = error;
    reply
}

/// A name of letters, digits, `-`, and `_` can lead nowhere else.
fn safe(name: &str) -> Result<&str, String> {
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_';
    if (1..=128).contains(&name.len()) && name.bytes().all(allowed) {
        Ok(name)
    } else {
        Err(format!("'{name}' is not a valid review file name."))
    }
}

/// A review that cannot be read is left out; it does not hide the others.
async fn list(system: &System) -> Result<Vec<Value>, String> {
    let folder = format!("{FOLDER}/{REVIEWS}");
    let mut names = system.list_folder(folder.clone()).await?;
    names.sort();
    let ids = names.iter().filter_map(|name| safe(name.strip_suffix(".json")?).ok());
    let reads: Vec<_> = ids.map(|id| (id, system.read_file(format!("{folder}/{id}.json"), None))).collect();
    let mut files = Vec::new();
    for (id, read) in reads {
        if let Some(content) = read.await {
            files.push(json!({ "id": id, "content": content }));
        }
    }
    Ok(files)
}

async fn write(system: &System, id: &str, content: String) -> Result<(), String> {
    let path = format!("{FOLDER}/{REVIEWS}/{}.json", safe(id)?);
    ignore_folder(system).await?;
    system.write_file(path, content).await
}

async fn delete(system: &System, id: &str) -> Result<(), String> {
    system.delete(format!("{FOLDER}/{REVIEWS}/{}.json", safe(id)?)).await
}

/// Returns where the export is, relative to the repository.
async fn export(system: &System, name: &str, content: String) -> Result<String, String> {
    let path = match name {
        AGENT_TODO => name.to_string(),
        AGENT_GUIDE => format!("{FOLDER}/{name}"),
        _ => format!("{FOLDER}/{EXPORTS}/{}.md", safe(name.strip_suffix(".md").unwrap_or(name))?),
    };
    if name != AGENT_TODO {
        ignore_folder(system).await?;
    }
    system.write_file(path.clone(), content).await?;
    Ok(path)
}

/// Keeps everything in the folder out of Git, unless the user decided otherwise.
async fn ignore_folder(system: &System) -> Result<(), String> {
    let path = format!("{FOLDER}/{IGNORE}");
    if exists(system, &path).await {
        return Ok(());
    }
    system.write_file(path, "*\n".into()).await
}

/// Moves what an older Commits left, file by file. A file that is already in
/// the new place, or that cannot be moved, stays where it was: a review is
/// never overwritten or lost.
async fn move_old_folder(system: &System) {
    if !exists(system, OLD_FOLDER).await {
        return;
    }
    for folder in [REVIEWS, EXPORTS] {
        let old = format!("{OLD_FOLDER}/{folder}");
        for name in system.list_folder(old.clone()).await.unwrap_or_default() {
            if ignore_folder(system).await.is_err() {
                return;
            }
            let _ = system.move_file(format!("{old}/{name}"), format!("{FOLDER}/{folder}/{name}")).await;
        }
        // Fails while something is left in it.
        let _ = system.delete(old).await;
    }
    let old_guide = format!("{OLD_FOLDER}/{AGENT_GUIDE}");
    if exists(system, FOLDER).await {
        let _ = system.move_file(old_guide.clone(), format!("{FOLDER}/{AGENT_GUIDE}")).await;
    }
    let Ok(left) = system.list_folder(OLD_FOLDER.into()).await else {
        return;
    };
    if left.iter().all(|name| name == IGNORE || name == AGENT_GUIDE) {
        for path in [old_guide, format!("{OLD_FOLDER}/{IGNORE}"), OLD_FOLDER.into()] {
            let _ = system.delete(path).await;
        }
    }
}

async fn exists(system: &System, path: &str) -> bool {
    system.files_exist(vec![path.into()]).await == [true]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::system::{Answer, Request};
    use crate::task::{Step, Task};
    use std::collections::BTreeMap;

    /// A repository in memory, whose folders are what its files are in, and
    /// the one path that cannot be written.
    #[derive(Default)]
    struct Files(BTreeMap<String, String>, Option<&'static str>);

    impl Files {
        fn with(files: &[(&str, &str)]) -> Self {
            Self(files.iter().map(|(path, text)| (path.to_string(), text.to_string())).collect(), None)
        }

        fn names(&self) -> Vec<&str> {
            self.0.keys().map(String::as_str).collect()
        }

        fn inside(&self, folder: &str) -> Vec<String> {
            let inner = self.0.keys().filter_map(|path| path.strip_prefix(folder)?.strip_prefix('/'));
            let mut names: Vec<String> = inner.map(|path| path.split('/').next().unwrap().to_string()).collect();
            names.dedup();
            // The order of a real folder is not known either.
            names.reverse();
            names
        }

        fn carry_out(&mut self, request: Request) -> Answer {
            match request {
                Request::FilesExist { paths } => {
                    let known = |path: &String| self.0.contains_key(path) || !self.inside(path).is_empty();
                    Answer::FilesExist { exist: paths.iter().map(known).collect() }
                }
                Request::ReadFile { path, max_bytes } => {
                    assert_eq!(max_bytes, None);
                    Answer::ReadFile { text: self.0.get(&path).filter(|text| *text != "unreadable").cloned() }
                }
                Request::ListFolder { path } => Answer::ListFolder { names: self.inside(&path), error: None },
                Request::WriteFile { path, .. } if self.1 == Some(path.as_str()) => {
                    Answer::WriteFile { error: Some("disk full".into()) }
                }
                Request::WriteFile { path, text } => {
                    self.0.insert(path, text);
                    Answer::WriteFile { error: None }
                }
                Request::MoveFile { from, to } => {
                    let error = match self.0.contains_key(&to) || !self.0.contains_key(&from) {
                        true => Some("no".into()),
                        false => {
                            let text = self.0.remove(&from).unwrap();
                            self.0.insert(to, text);
                            None
                        }
                    };
                    Answer::MoveFile { error }
                }
                Request::Delete { path } => {
                    self.0.remove(&path);
                    Answer::Delete { error: (!self.inside(&path).is_empty()).then(|| "not empty".into()) }
                }
                other => panic!("the review store asked for {other:?}"),
            }
        }

        fn ask(&mut self, message: Value) -> Value {
            let asked = ReviewStore::deserialize(message).unwrap();
            let mut task = Task::new(|system| review_store(system, asked));
            let mut answers = Vec::new();
            loop {
                match task.resume(answers) {
                    Step::Done(reply) => return reply,
                    Step::Requests(requests) => {
                        answers = requests.into_iter().map(|(id, request)| (id, self.carry_out(request))).collect();
                    }
                }
            }
        }
    }

    #[test]
    fn lists_reviews_by_name_and_nothing_else() {
        let mut files = Files::with(&[
            (".commits/reviews/b.json", "2"),
            (".commits/reviews/a.json", "1"),
            (".commits/reviews/c.json", "unreadable"),
            (".commits/reviews/a.json.tmp-write", "half"),
            (".commits/reviews/not safe.json", "x"),
            (".commits/exports/a.md", "x"),
        ]);
        assert_eq!(
            files.ask(json!({ "op": "list", "requestId": 7 })),
            json!({
                "command": "reviewStore", "requestId": 7, "op": "list", "error": null,
                "files": [{ "id": "a", "content": "1" }, { "id": "b", "content": "2" }]
            })
        );
    }

    #[test]
    fn every_write_keeps_the_folder_out_of_git_but_not_against_the_user() {
        let mut files = Files::default();
        files.ask(json!({ "op": "write", "id": "r-1", "content": "{}" }));
        assert_eq!(files.0[".commits/.gitignore"], "*\n");
        assert_eq!(files.0[".commits/reviews/r-1.json"], "{}");
        files.0.insert(".commits/.gitignore".into(), "exports".into());
        files.ask(json!({ "op": "write", "id": "r-1", "content": "{ }" }));
        assert_eq!(files.0[".commits/.gitignore"], "exports");
    }

    #[test]
    fn an_export_goes_where_its_name_says() {
        for (name, path) in [
            (AGENT_TODO, "tmp-code-review-latest.md"),
            (AGENT_GUIDE, ".commits/AGENTS.md"),
            ("review-1.md", ".commits/exports/review-1.md"),
        ] {
            let mut files = Files::default();
            let reply = files.ask(json!({ "op": "export", "fileName": name, "content": "text" }));
            assert_eq!((&reply["path"], &reply["error"]), (&json!(path), &Value::Null));
            assert_eq!(files.0[path], "text");
            assert_eq!(files.0.contains_key(".commits/.gitignore"), name != AGENT_TODO);
        }
    }

    #[test]
    fn a_failed_write_is_an_error_in_the_reply() {
        for (message, path) in [
            (json!({ "op": "write", "id": "r-1", "content": "{}" }), ".commits/reviews/r-1.json"),
            (json!({ "op": "export", "fileName": "r-1.md", "content": "x" }), ".commits/exports/r-1.md"),
            (json!({ "op": "export", "fileName": AGENT_TODO, "content": "x" }), AGENT_TODO),
        ] {
            let mut files = Files(BTreeMap::new(), Some(path));
            let reply = files.ask(message);
            assert_eq!((&reply["error"], reply.get("path")), (&json!("disk full"), None), "{path}");
            assert!(!files.0.contains_key(path));
        }
    }

    #[test]
    fn no_review_is_written_where_git_would_see_it() {
        let mut files = Files(BTreeMap::new(), Some(".commits/.gitignore"));
        let reply = files.ask(json!({ "op": "write", "id": "r-1", "content": "{}" }));
        assert_eq!((&reply["error"], files.0.len()), (&json!("disk full"), 0));
    }

    #[test]
    fn a_name_that_leads_elsewhere_touches_nothing() {
        let long = "a".repeat(129);
        for name in ["", "../x", "a/b", "a\\b", "a.b", "ä", long.as_str()] {
            for message in [
                json!({ "op": "write", "id": name, "content": "" }),
                json!({ "op": "delete", "id": name }),
                json!({ "op": "export", "fileName": format!("{name}.md"), "content": "" }),
            ] {
                let mut files = Files::default();
                let reply = files.ask(message);
                assert!(reply["error"].as_str().unwrap().contains("not a valid"), "{name}");
                assert!(files.0.is_empty());
            }
        }
    }

    #[test]
    fn moves_the_files_of_an_older_version() {
        let mut files = Files::with(&[
            (".tmp-code-review/.gitignore", "*\n"),
            (".tmp-code-review/AGENTS.md", "guide"),
            (".tmp-code-review/exports/r-1.md", "md"),
            (".tmp-code-review/reviews/r-1.json", "1"),
        ]);
        files.ask(json!({ "op": "list" }));
        assert_eq!(
            files.names(),
            [".commits/.gitignore", ".commits/AGENTS.md", ".commits/exports/r-1.md", ".commits/reviews/r-1.json"]
        );
    }

    #[test]
    fn moving_overwrites_nothing_and_loses_nothing() {
        let kept = [
            (".commits/.gitignore", "*\n"),
            (".commits/reviews/r-1.json", "new"),
            (".tmp-code-review/notes.txt", "mine"),
            (".tmp-code-review/reviews/r-1.json", "old"),
        ];
        let mut files = Files::with(&kept);
        files.ask(json!({ "op": "list" }));
        assert_eq!(files.0, Files::with(&kept).0);
    }
}
