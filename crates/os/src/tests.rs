use crate::{materialize_tool_args, read_repository_file, run_tool, ToolBlob, ToolRun};

#[test]
fn writes_both_diff_sides_and_substitutes_their_paths() {
    let directory = tempfile::tempdir().unwrap();
    let run = ToolRun {
        program: "code".into(),
        args: vec!["--diff".into(), "{left}".into(), "{right}".into()],
        left: Some(ToolBlob {
            name: "a.ts".into(),
            bytes: b"a".to_vec(),
        }),
        right: Some(ToolBlob {
            name: "a.ts".into(),
            bytes: b"b".to_vec(),
        }),
    };

    let args = materialize_tool_args(&run, directory.path()).unwrap();

    assert_eq!(args[0], "--diff");
    assert_ne!(args[1], args[2]);
    assert_eq!(std::fs::read_to_string(&args[1]).unwrap(), "a");
    assert_eq!(std::fs::read_to_string(&args[2]).unwrap(), "b");
    assert!(args[1].ends_with("a.ts") && args[2].ends_with("a.ts"));
}

#[test]
fn keeps_a_crafted_file_name_inside_the_temporary_directory() {
    let directory = tempfile::tempdir().unwrap();
    let run = ToolRun {
        program: "code".into(),
        args: vec!["{left}".into()],
        left: Some(ToolBlob {
            name: "../../escaped.txt".into(),
            bytes: b"a".to_vec(),
        }),
        right: None,
    };

    let args = materialize_tool_args(&run, directory.path()).unwrap();

    assert!(std::path::Path::new(&args[0]).starts_with(directory.path()));
    assert!(args[0].ends_with("escaped.txt"));
}

#[test]
fn leaves_a_run_without_diff_sides_untouched() {
    let directory = tempfile::tempdir().unwrap();
    let run = ToolRun {
        program: "code".into(),
        args: vec!["-n".into(), "C:/repo".into()],
        left: None,
        right: None,
    };

    let args = materialize_tool_args(&run, directory.path()).unwrap();

    assert_eq!(args, vec!["-n".to_string(), "C:/repo".to_string()]);
    assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 0);
}

#[test]
fn reports_a_program_that_cannot_be_started() {
    let outcome = run_tool(&ToolRun {
        program: "commits-no-such-program-3f9a".into(),
        args: vec!["--version".into()],
        left: None,
        right: None,
    });
    assert!(outcome.is_err());

    let empty = run_tool(&ToolRun {
        program: "".into(),
        args: vec![],
        left: None,
        right: None,
    });
    assert!(empty.is_err());
}

#[test]
fn reads_only_files_inside_the_repository() {
    let root = std::env::temp_dir().join(format!("commits-os-read-{}", std::process::id()));
    let nested = root.join("src");
    std::fs::create_dir_all(&nested).unwrap();
    std::fs::write(nested.join("file.txt"), "one\ntwo\n").unwrap();
    std::fs::write(nested.join("latin.txt"), b"caf\xe9").unwrap();
    let outside =
        std::env::temp_dir().join(format!("commits-os-outside-{}.txt", std::process::id()));
    std::fs::write(&outside, "secret").unwrap();

    assert_eq!(
        read_repository_file(&root, "src/file.txt").unwrap(),
        Some("one\ntwo\n".into())
    );
    assert_eq!(read_repository_file(&root, "src/missing.txt").unwrap(), None);
    assert_eq!(
        read_repository_file(&root, "src/latin.txt").unwrap(),
        Some("caf\u{fffd}".into())
    );
    assert_eq!(read_repository_file(&root, "src").unwrap(), None);
    assert!(read_repository_file(
        &root,
        &format!("../{}", outside.file_name().unwrap().to_string_lossy())
    )
    .is_err());

    std::fs::remove_dir_all(&root).ok();
    std::fs::remove_file(&outside).ok();
}
