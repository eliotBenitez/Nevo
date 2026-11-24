use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension};

const SCHEMA_VERSION: i32 = 1;
const BACKFILLED_KEY: &str = "backfilled";

pub(crate) fn flashcards_db_path(workspace: &Path) -> PathBuf {
    workspace.join(".nevo").join("flashcards.sqlite")
}

/// Opens (creating if needed) the workspace-local flashcards SQLite database
/// and ensures its schema is current.
pub(crate) fn open_flashcards_db(workspace: &Path) -> Result<Connection, String> {
    std::fs::create_dir_all(workspace.join(".nevo")).map_err(|error| error.to_string())?;
    let connection =
        Connection::open(flashcards_db_path(workspace)).map_err(|error| error.to_string())?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA journal_mode=WAL;")
        .map_err(|error| error.to_string())?;
    migrate(&connection)?;
    Ok(connection)
}

/// Folds WAL frames into the main database file before workspace backup.
pub fn checkpoint_flashcards(workspace: &Path) -> Result<(), String> {
    let path = flashcards_db_path(workspace);
    if !path.is_file() {
        return Ok(());
    }
    let connection = Connection::open(path).map_err(|error| error.to_string())?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn migrate(connection: &Connection) -> Result<(), String> {
    let version: i32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version >= SCHEMA_VERSION {
        return Ok(());
    }
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS flashcards (
               id TEXT PRIMARY KEY,
               note_id TEXT NOT NULL,
               card_kind TEXT NOT NULL,
               front TEXT NOT NULL,
               back TEXT NOT NULL,
               hint TEXT NOT NULL DEFAULT '',
               cloze_index INTEGER NOT NULL DEFAULT 0,
               active INTEGER NOT NULL DEFAULT 1,
               suspended INTEGER NOT NULL DEFAULT 0,
               state INTEGER NOT NULL DEFAULT 0,
               stability REAL NOT NULL DEFAULT 0.0,
               difficulty REAL NOT NULL DEFAULT 0.0,
               elapsed_days REAL NOT NULL DEFAULT 0.0,
               scheduled_days REAL NOT NULL DEFAULT 0.0,
               reps INTEGER NOT NULL DEFAULT 0,
               lapses INTEGER NOT NULL DEFAULT 0,
               due TEXT NOT NULL,
               last_review TEXT,
               created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS flashcards_note_id ON flashcards(note_id);
             CREATE INDEX IF NOT EXISTS flashcards_active_due ON flashcards(active, suspended, due);
             CREATE TABLE IF NOT EXISTS review_logs (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               card_id TEXT NOT NULL,
               rating INTEGER NOT NULL,
               state_before INTEGER NOT NULL,
               stability_before REAL NOT NULL,
               difficulty_before REAL NOT NULL,
               scheduled_days REAL NOT NULL,
               reviewed_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS review_logs_reviewed_at ON review_logs(reviewed_at);
             CREATE TABLE IF NOT EXISTS flashcards_meta (
               key TEXT PRIMARY KEY,
               value TEXT
             );",
        )
        .map_err(|error| error.to_string())?;
    connection
        .pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn is_backfilled(connection: &Connection) -> Result<bool, String> {
    let value: Option<String> = connection
        .query_row(
            "SELECT value FROM flashcards_meta WHERE key = ?1",
            [BACKFILLED_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    Ok(value.as_deref() == Some("1"))
}

pub(super) fn mark_backfilled(connection: &Connection) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO flashcards_meta(key, value) VALUES (?1, '1')
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [BACKFILLED_KEY],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_creation_is_idempotent_and_migration_guard_short_circuits() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-flashcards-schema-{}", uuid::Uuid::new_v4()));

        let connection = open_flashcards_db(&workspace).expect("open flashcards db");
        let version: i32 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, SCHEMA_VERSION);
        drop(connection);

        let reopened = open_flashcards_db(&workspace).expect("reopen flashcards db");
        let version: i32 = reopened
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version again");
        assert_eq!(version, SCHEMA_VERSION);

        assert!(flashcards_db_path(&workspace).is_file());
        checkpoint_flashcards(&workspace).expect("checkpoint");
        let _ = std::fs::remove_dir_all(workspace);
    }
}
