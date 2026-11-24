use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Utc;
use rusqlite::Connection;

const SCHEMA_VERSION: i32 = 2;

pub(crate) fn flashcards_db_path(workspace: &Path) -> PathBuf {
    workspace.join(".nevo").join("flashcards.sqlite")
}

/// Opens (creating if needed) the workspace-local flashcards SQLite database
/// and ensures its schema is current.
pub(crate) fn open_flashcards_db(workspace: &Path) -> Result<Connection, String> {
    std::fs::create_dir_all(workspace.join(".nevo")).map_err(|error| error.to_string())?;
    let mut connection =
        Connection::open(flashcards_db_path(workspace)).map_err(|error| error.to_string())?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA journal_mode=WAL;")
        .map_err(|error| error.to_string())?;
    migrate(&mut connection)?;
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

fn migrate(connection: &mut Connection) -> Result<(), String> {
    let version: i32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version == SCHEMA_VERSION {
        return Ok(());
    }
    if version > SCHEMA_VERSION {
        return Err(format!(
            "Unsupported flashcards database schema version {version}"
        ));
    }

    let tx = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    if version == 0 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS decks (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               description TEXT NOT NULL DEFAULT '',
               created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS flashcards (
               id TEXT PRIMARY KEY,
               note_id TEXT NOT NULL DEFAULT '',
               deck_id TEXT NOT NULL DEFAULT 'default',
               card_kind TEXT NOT NULL,
               front TEXT NOT NULL,
               back TEXT NOT NULL,
               hint TEXT NOT NULL DEFAULT '',
               tags TEXT NOT NULL DEFAULT '[]',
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
             CREATE INDEX IF NOT EXISTS flashcards_deck_id ON flashcards(deck_id);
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
    } else if version == 1 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS decks (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               description TEXT NOT NULL DEFAULT '',
               created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL
             );
             ALTER TABLE flashcards ADD COLUMN deck_id TEXT NOT NULL DEFAULT 'default';
             ALTER TABLE flashcards ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
             CREATE INDEX IF NOT EXISTS flashcards_deck_id ON flashcards(deck_id);",
        )
        .map_err(|error| error.to_string())?;

        let active_count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM flashcards WHERE active = 1",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        if active_count > 0 {
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "INSERT OR IGNORE INTO decks (id, name, description, created_at, updated_at)
                 VALUES ('default', '', '', ?1, ?1)",
                [&now],
            )
            .map_err(|error| error.to_string())?;
        }
    }

    tx.pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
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

    #[test]
    fn migrates_v1_database_preserving_cards_and_review_logs() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-flashcards-v1-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(workspace.join(".nevo")).expect("create .nevo");
        let db_path = flashcards_db_path(&workspace);

        let conn = Connection::open(&db_path).expect("open v1 db");
        conn.execute_batch(
            "CREATE TABLE flashcards (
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
             CREATE TABLE review_logs (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               card_id TEXT NOT NULL,
               rating INTEGER NOT NULL,
               state_before INTEGER NOT NULL,
               stability_before REAL NOT NULL,
               difficulty_before REAL NOT NULL,
               scheduled_days REAL NOT NULL,
               reviewed_at TEXT NOT NULL
             );
             CREATE TABLE flashcards_meta (key TEXT PRIMARY KEY, value TEXT);
             INSERT INTO flashcards (
               id, note_id, card_kind, front, back, state, stability, difficulty, reps, due, created_at, updated_at
             ) VALUES (
               'legacy-1', 'note-1', 'qa', 'Q', 'A', 2, 5.5, 4.2, 3, '2026-01-01T00:00:00Z', '2025-12-01T00:00:00Z', '2025-12-01T00:00:00Z'
             );
             INSERT INTO review_logs (card_id, rating, state_before, stability_before, difficulty_before, scheduled_days, reviewed_at)
             VALUES ('legacy-1', 3, 0, 0.0, 0.0, 3.0, '2025-12-01T00:00:00Z');
             PRAGMA user_version = 1;",
        )
        .expect("seed v1");
        drop(conn);

        let migrated = open_flashcards_db(&workspace).expect("migrate v1 -> v2");
        let version: i32 = migrated
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("version");
        assert_eq!(version, 2);

        let (deck_id, front, reps, stability): (String, String, i32, f64) = migrated
            .query_row(
                "SELECT deck_id, front, reps, stability FROM flashcards WHERE id = 'legacy-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("legacy card preserved");
        assert_eq!(deck_id, "default");
        assert_eq!(front, "Q");
        assert_eq!(reps, 3);
        assert!((stability - 5.5).abs() < f64::EPSILON);

        let default_deck_exists: i64 = migrated
            .query_row("SELECT COUNT(*) FROM decks WHERE id = 'default'", [], |r| {
                r.get(0)
            })
            .expect("default deck");
        assert_eq!(default_deck_exists, 1);

        let log_count: i64 = migrated
            .query_row(
                "SELECT COUNT(*) FROM review_logs WHERE card_id = 'legacy-1'",
                [],
                |r| r.get(0),
            )
            .expect("review log preserved");
        assert_eq!(log_count, 1);

        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn rejects_future_schema_version() {
        let workspace =
            std::env::temp_dir().join(format!("nevo-flashcards-future-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(workspace.join(".nevo")).expect("create .nevo");
        let conn = Connection::open(flashcards_db_path(&workspace)).expect("open");
        conn.pragma_update(None, "user_version", 99)
            .expect("set future version");
        drop(conn);

        let err = open_flashcards_db(&workspace).expect_err("must reject future version");
        assert!(err.contains("Unsupported flashcards database schema version"));
        let _ = std::fs::remove_dir_all(workspace);
    }
}
