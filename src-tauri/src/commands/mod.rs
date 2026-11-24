pub mod ai;
pub mod ai_credentials;
pub mod auth;
pub mod config;
pub mod database;
pub mod dictation;
pub mod flashcards;
pub mod folder;
pub mod fonts;
pub mod github_sync;
pub mod graph;
pub(crate) mod ipc_request;
pub mod kanban;
pub mod kanban_ops;
mod kanban_paths;
pub mod mcp;
#[cfg(desktop)]
pub mod mcp_registration;
pub mod note;
pub mod note_index;
pub mod notebook_export;
pub mod notion_import;
pub mod path_utils;
pub mod pdf;
#[cfg(desktop)]
pub mod speech_models;
#[cfg(desktop)]
pub mod spellcheck;
pub mod system;
pub mod templates;
#[cfg(desktop)]
pub mod transcription;
pub mod typst_export;
pub mod voice_recording;
pub mod workspace;
pub mod workspace_transfer;
pub(crate) mod zip_paths;
