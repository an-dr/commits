//! The Git logic both products share: the desktop app links it, the VS Code
//! extension loads it as WebAssembly. It touches nothing itself: no process,
//! file, thread, clock, or network. Docs: ADR-028
#![forbid(unsafe_code)]

pub mod action;
pub mod agent_instructions;
pub mod avatar;
pub mod blame;
pub mod git_parsers;
pub mod operation;
pub mod query;
pub mod review_store;
pub mod status;
pub mod stopped;
pub mod system;
pub mod task;
