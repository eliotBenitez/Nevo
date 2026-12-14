use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension};

/// Bumped whenever `notes_index`/`note_tags`/`index_meta` structure changes.
/// Guards the migration in `migrate` via `PRAGMA user_version` so an
/// already-current database file skips the (idempotent, but non-free)
/// `CREATE TABLE`/`CREATE INDEX` batch on every open.
const SCHEMA_VERSION: i32 = 6;

/// `index_meta` key marking that a full `reindex_all` backfill has run at
/// least once for this workspace. See `is_backfilled`/`mark_backfilled`.
const BACKFILLED_KEY: &str = "backfilled";

pub(super) fn notes_index_path(workspace: &Path) -> PathBuf {
    workspace.join(".nevo").join("notes.sqlite")
}

/// Opens (creating if needed) the workspace-local note metadata index and
/// ensures its schema is current. Mirrors `database::open_database`'s
/// connection setup (WAL + busy timeout) so concurrent readers/writers behave
/// the same way as the existing per-workspace database-block store.
pub(crate) fn open_notes_index(workspace: &Path) -> Result<Connection, String> {
    std::fs::create_dir_all(workspace.join(".nevo")).map_err(|error| error.to_string())?;
    let mut connection =
        Connection::open(notes_index_path(workspace)).map_err(|error| error.to_string())?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA journal_mode=WAL;")
        .map_err(|error| error.to_string())?;
    migrate(&mut connection)?;
    Ok(connection)
}

fn migrate(connection: &mut Connection) -> Result<(), String> {
    let version: i32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version >= SCHEMA_VERSION {
        return Ok(());
    }

    let tx = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;

    let version: i32 = tx
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version >= SCHEMA_VERSION {
        return Ok(());
    }

    if version < 2 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS notes_index (
               note_id TEXT PRIMARY KEY,
               title TEXT NOT NULL DEFAULT '',
               folder_id TEXT,
               folder_path TEXT NOT NULL DEFAULT '',
               note_type TEXT,
               status TEXT,
               date TEXT,
               created_at TEXT NOT NULL DEFAULT '',
               updated_at TEXT NOT NULL DEFAULT ''
             );
             CREATE TABLE IF NOT EXISTS note_tags (
               note_id TEXT NOT NULL,
               tag TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS note_tags_tag ON note_tags(tag);
             CREATE INDEX IF NOT EXISTS note_tags_note_id ON note_tags(note_id);
             CREATE TABLE IF NOT EXISTS index_meta (
               key TEXT PRIMARY KEY,
               value TEXT
             );",
        )
        .map_err(|error| error.to_string())?;
    }
    if version < 3 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS pdf_meta (
               asset_src TEXT PRIMARY KEY,
               filename TEXT NOT NULL DEFAULT '',
               page_count INTEGER NOT NULL DEFAULT 0,
               extracted_at TEXT NOT NULL DEFAULT ''
             );
             CREATE TABLE IF NOT EXISTS pdf_pages (
               asset_src TEXT NOT NULL,
               page_number INTEGER NOT NULL,
               content TEXT NOT NULL DEFAULT '',
               PRIMARY KEY (asset_src, page_number)
             );
             CREATE TABLE IF NOT EXISTS note_pdf_links (
               note_id TEXT NOT NULL,
               asset_src TEXT NOT NULL,
               filename TEXT NOT NULL DEFAULT '',
               PRIMARY KEY (note_id, asset_src)
             );
             CREATE INDEX IF NOT EXISTS note_pdf_links_asset ON note_pdf_links(asset_src);
             CREATE INDEX IF NOT EXISTS pdf_pages_asset ON pdf_pages(asset_src);",
        )
        .map_err(|error| error.to_string())?;
    }
    if version < 4 {
        let mut stmt = tx
            .prepare("PRAGMA table_info(notes_index)")
            .map_err(|error| error.to_string())?;
        let existing_cols: std::collections::HashSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| error.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|error| error.to_string())?;
        drop(stmt);

        if !existing_cols.contains("icon") {
            tx.execute(
                "ALTER TABLE notes_index ADD COLUMN icon TEXT NOT NULL DEFAULT ''",
                [],
            )
            .map_err(|error| error.to_string())?;
        }
        if !existing_cols.contains("preview_text") {
            tx.execute(
                "ALTER TABLE notes_index ADD COLUMN preview_text TEXT NOT NULL DEFAULT ''",
                [],
            )
            .map_err(|error| error.to_string())?;
        }
        if !existing_cols.contains("document_kind") {
            tx.execute("ALTER TABLE notes_index ADD COLUMN document_kind TEXT", [])
                .map_err(|error| error.to_string())?;
        }
        if !existing_cols.contains("notebook_page_count") {
            tx.execute(
                "ALTER TABLE notes_index ADD COLUMN notebook_page_count INTEGER",
                [],
            )
            .map_err(|error| error.to_string())?;
        }

        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS notes_index_updated_at ON notes_index(updated_at DESC);
             CREATE INDEX IF NOT EXISTS notes_index_created_at ON notes_index(created_at DESC);
             CREATE INDEX IF NOT EXISTS notes_index_folder_id ON notes_index(folder_id);
             CREATE INDEX IF NOT EXISTS notes_index_status ON notes_index(status);
             CREATE INDEX IF NOT EXISTS notes_index_note_type ON notes_index(note_type);
             CREATE INDEX IF NOT EXISTS notes_index_date ON notes_index(date);

             CREATE TABLE IF NOT EXISTS note_blocks (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               note_id TEXT NOT NULL,
               block_index INTEGER NOT NULL,
               text TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS note_blocks_note_id ON note_blocks(note_id);
             CREATE VIRTUAL TABLE IF NOT EXISTS note_blocks_fts USING fts5(
               text,
               content='note_blocks',
               content_rowid='id',
               tokenize='unicode61 remove_diacritics 0'
             );
             CREATE VIRTUAL TABLE IF NOT EXISTS pdf_pages_fts USING fts5(
               asset_src UNINDEXED,
               page_number UNINDEXED,
               filename,
               content,
               tokenize='unicode61 remove_diacritics 0'
             );
             DELETE FROM pdf_pages_fts;
             INSERT INTO pdf_pages_fts(asset_src, page_number, filename, content)
             SELECT p.asset_src, p.page_number, COALESCE(m.filename, ''), p.content
             FROM pdf_pages p
             LEFT JOIN pdf_meta m ON m.asset_src = p.asset_src;
             DELETE FROM index_meta WHERE key = 'backfilled';",
        )
        .map_err(|error| error.to_string())?;
    }
    if version < 5 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS note_properties (
               note_id TEXT NOT NULL,
               prop_key TEXT NOT NULL,
               prop_key_lower TEXT NOT NULL,
               prop_type TEXT NOT NULL,
               value_text TEXT NOT NULL DEFAULT '',
               value_text_lower TEXT NOT NULL DEFAULT '',
               value_num REAL
             );
             CREATE INDEX IF NOT EXISTS note_properties_note_id ON note_properties(note_id);
             CREATE INDEX IF NOT EXISTS note_properties_key_val ON note_properties(prop_key_lower, value_text_lower);
             DELETE FROM index_meta WHERE key = 'backfilled';",
        )
        .map_err(|error| error.to_string())?;
    }
    if version < 6 {
        let mut stmt = tx
            .prepare("PRAGMA table_info(note_tags)")
            .map_err(|error| error.to_string())?;
        let existing_tag_cols: std::collections::HashSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| error.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|error| error.to_string())?;
        drop(stmt);

        if !existing_tag_cols.contains("tag_lower") {
            tx.execute(
                "ALTER TABLE note_tags ADD COLUMN tag_lower TEXT NOT NULL DEFAULT ''",
                [],
            )
            .map_err(|error| error.to_string())?;
        }

        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS note_tags_tag_lower ON note_tags(tag_lower);
             CREATE INDEX IF NOT EXISTS note_tags_note_tag_lower ON note_tags(note_id, tag_lower);
             CREATE INDEX IF NOT EXISTS note_properties_note_key_val ON note_properties(note_id, prop_key_lower, value_text_lower);
             DELETE FROM index_meta WHERE key = 'backfilled';",
        )
        .map_err(|error| error.to_string())?;
    }
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(())
}

/// Whether a full `reindex_all` backfill has already run once for this
/// workspace's index. Used to gate the one-time backfill in
/// `query_notes_impl` so it doesn't re-walk the manifest on every call once
/// the incremental create/save/move hooks are keeping the index current.
pub(crate) fn is_backfilled(connection: &Connection) -> Result<bool, String> {
    let value: Option<String> = connection
        .query_row(
            "SELECT value FROM index_meta WHERE key = ?1",
            [BACKFILLED_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    Ok(value.as_deref() == Some("1"))
}

/// Marks the workspace index as backfilled so future `query_notes` calls
/// skip the full manifest walk. Idempotent (upsert).
pub(crate) fn mark_backfilled(connection: &Connection) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO index_meta(key, value) VALUES (?1, '1')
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
            std::env::temp_dir().join(format!("nevo-note-index-schema-{}", uuid::Uuid::new_v4()));

        let connection = open_notes_index(&workspace).expect("open notes index");
        let version: i32 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, SCHEMA_VERSION);
        drop(connection);

        // Reopening an already-migrated database must not error even though
        // the CREATE TABLE/INDEX statements would otherwise re-run.
        let reopened = open_notes_index(&workspace).expect("reopen notes index");
        let version: i32 = reopened
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read user_version again");
        assert_eq!(version, SCHEMA_VERSION);

        assert!(notes_index_path(&workspace).is_file());
        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn upgrades_v2_database_to_v3_preserving_existing_rows() {
        let workspace = std::env::temp_dir().join(format!(
            "nevo-note-index-v2-upgrade-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(workspace.join(".nevo")).expect("create .nevo");
        let db_path = notes_index_path(&workspace);
        {
            let conn = Connection::open(&db_path).expect("create v2 db");
            conn.execute_batch(
                "CREATE TABLE notes_index (
                   note_id TEXT PRIMARY KEY,
                   title TEXT NOT NULL DEFAULT '',
                   folder_id TEXT,
                   folder_path TEXT NOT NULL DEFAULT '',
                   note_type TEXT,
                   status TEXT,
                   date TEXT,
                   created_at TEXT NOT NULL DEFAULT '',
                   updated_at TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE note_tags (note_id TEXT NOT NULL, tag TEXT NOT NULL);
                 CREATE TABLE index_meta (key TEXT PRIMARY KEY, value TEXT);
                 INSERT INTO notes_index(note_id, title) VALUES ('n1', 'Legacy Note');
                 INSERT INTO note_tags(note_id, tag) VALUES ('n1', 'research');
                 PRAGMA user_version = 2;",
            )
            .expect("seed v2 schema");
        }

        let upgraded = open_notes_index(&workspace).expect("upgrade v2 to v3");
        let version: i32 = upgraded
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded version");
        assert_eq!(version, SCHEMA_VERSION);

        let title: String = upgraded
            .query_row(
                "SELECT title FROM notes_index WHERE note_id = 'n1'",
                [],
                |row| row.get(0),
            )
            .expect("existing note row preserved");
        assert_eq!(title, "Legacy Note");

        let pdf_count: i64 = upgraded
            .query_row("SELECT COUNT(*) FROM pdf_meta", [], |row| row.get(0))
            .expect("pdf_meta table created");
        assert_eq!(pdf_count, 0);

        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn upgrades_v3_database_to_v4_and_populates_pdf_pages_fts() {
        let workspace = std::env::temp_dir().join(format!(
            "nevo-note-index-v3-upgrade-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(workspace.join(".nevo")).expect("create .nevo");
        let db_path = notes_index_path(&workspace);
        {
            let conn = Connection::open(&db_path).expect("create v3 db");
            conn.execute_batch(
                "CREATE TABLE notes_index (
                   note_id TEXT PRIMARY KEY,
                   title TEXT NOT NULL DEFAULT '',
                   folder_id TEXT,
                   folder_path TEXT NOT NULL DEFAULT '',
                   note_type TEXT,
                   status TEXT,
                   date TEXT,
                   created_at TEXT NOT NULL DEFAULT '',
                   updated_at TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE note_tags (note_id TEXT NOT NULL, tag TEXT NOT NULL);
                 CREATE TABLE index_meta (key TEXT PRIMARY KEY, value TEXT);
                 CREATE TABLE pdf_meta (
                   asset_src TEXT PRIMARY KEY,
                   filename TEXT NOT NULL DEFAULT '',
                   page_count INTEGER NOT NULL DEFAULT 0,
                   extracted_at TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE pdf_pages (
                   asset_src TEXT NOT NULL,
                   page_number INTEGER NOT NULL,
                   content TEXT NOT NULL DEFAULT '',
                   PRIMARY KEY (asset_src, page_number)
                 );
                 CREATE TABLE note_pdf_links (
                   note_id TEXT NOT NULL,
                   asset_src TEXT NOT NULL,
                   filename TEXT NOT NULL DEFAULT '',
                   PRIMARY KEY (note_id, asset_src)
                 );
                 INSERT INTO pdf_meta(asset_src, filename, page_count, extracted_at)
                 VALUES ('assets/doc.pdf', 'report.pdf', 1, '2026-01-01T00:00:00Z');
                 INSERT INTO pdf_pages(asset_src, page_number, content)
                 VALUES ('assets/doc.pdf', 1, 'Quarterly revenue calibration');
                 PRAGMA user_version = 3;",
            )
            .expect("seed v3 schema");
        }

        let upgraded = open_notes_index(&workspace).expect("upgrade v3 to v4");
        let version: i32 = upgraded
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read upgraded version");
        assert_eq!(version, SCHEMA_VERSION);

        let fts_hits: i64 = upgraded
            .query_row(
                "SELECT COUNT(*) FROM pdf_pages_fts WHERE pdf_pages_fts MATCH '\"calibration\"*'",
                [],
                |row| row.get(0),
            )
            .expect("query populated pdf_pages_fts");
        assert_eq!(fts_hits, 1);

        let has_tag_lower: bool = upgraded
            .prepare("PRAGMA table_info(note_tags)")
            .expect("prepare pragma")
            .query_map([], |row| row.get::<_, String>(1))
            .expect("query pragma")
            .filter_map(Result::ok)
            .any(|col| col == "tag_lower");
        assert!(has_tag_lower, "v6 migration must add note_tags.tag_lower");

        let has_prop_table: i64 = upgraded
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'note_properties'",
                [],
                |row| row.get(0),
            )
            .expect("check note_properties table");
        assert_eq!(has_prop_table, 1);

        let _ = std::fs::remove_dir_all(workspace);
    }
}
