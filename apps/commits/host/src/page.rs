use std::path::PathBuf;

/// File loaded into the web panel at startup, resolved beside the executable.
const PAGE_FILE: &str = "page.html";

/// Reads `page.html` beside the running executable so rebuilding the web bundle
/// does not require recompiling the Rust host (ADR-016).
pub fn read_page_html() -> Result<String, String> {
    let path = resolve_page_path().ok_or_else(|| String::from("could not resolve page path"))?;
    std::fs::read_to_string(&path).map_err(|error| format!("reading {}: {error}", path.display()))
}

fn resolve_page_path() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    Some(executable.parent()?.join(PAGE_FILE))
}
