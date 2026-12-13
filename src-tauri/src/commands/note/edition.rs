use chrono::{Datelike, Utc};
use serde_json::json;
use uuid::Uuid;

use crate::commands::folder::{load_manifest, manifest_lock};
use crate::commands::note::{
    empty_doc, insert_note_in_folder, note_path, NoteDocument, NoteProperties,
};
use crate::commands::note_index as note_index_module;
use crate::commands::path_utils::{normalize_workspace_path, write_atomic};
use crate::commands::workspace::{
    folder_exists, NoteMeta, WorkspaceManifest, CURRENT_WORKSPACE_SCHEMA_VERSION,
};

#[tauri::command]
pub async fn create_edition(
    workspace_path: String,
    folder_id: Option<String>,
    title: String,
    icon: String,
    profile: String,
) -> Result<NoteDocument, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_edition_impl(workspace_path, folder_id, title, icon, profile)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn create_edition_impl(
    workspace_path: String,
    folder_id: Option<String>,
    title: String,
    icon: String,
    profile: String,
) -> Result<NoteDocument, String> {
    create_edition_impl_with_manifest_writer(
        workspace_path,
        folder_id,
        title,
        icon,
        profile,
        crate::commands::folder::save_manifest,
    )
}

pub(crate) fn create_edition_impl_with_manifest_writer<F>(
    workspace_path: String,
    folder_id: Option<String>,
    title: String,
    icon: String,
    profile: String,
    mut write_manifest: F,
) -> Result<NoteDocument, String>
where
    F: FnMut(&str, &WorkspaceManifest) -> Result<(), String>,
{
    if !matches!(profile.as_str(), "book" | "report" | "article") {
        return Err("Unsupported edition profile".to_string());
    }
    let workspace_path = normalize_workspace_path(&workspace_path)?
        .to_string_lossy()
        .into_owned();
    let lock = manifest_lock(&workspace_path);
    let _manifest_guard = lock.lock().map_err(|error| error.to_string())?;
    let mut manifest = load_manifest(&workspace_path)?;
    if manifest.schema_version > CURRENT_WORKSPACE_SCHEMA_VERSION {
        return Err(format!(
            "workspace-schema-too-new:{}:{}",
            manifest.schema_version, CURRENT_WORKSPACE_SCHEMA_VERSION
        ));
    }
    if let Some(folder_id) = &folder_id {
        if !folder_exists(&manifest.tree, folder_id) {
            return Err("Target folder not found".to_string());
        }
    }

    // Persist the compatibility gate before creating any edition payload.
    if manifest.schema_version < 3 {
        manifest.schema_version = 3;
        write_manifest(&workspace_path, &manifest)?;
    }

    let now = Utc::now();
    let now_rfc3339 = now.to_rfc3339();
    let year = now.year().to_string();
    let id = Uuid::new_v4().to_string();
    let mut extra = serde_json::Map::new();
    extra.insert("documentKind".to_string(), json!("edition"));
    extra.insert(
        "edition".to_string(),
        json!({
            "version": 1,
            "profile": profile,
            "cover": {
                "enabled": true,
                "subtitle": "",
                "year": year,
            },
            "chapters": []
        }),
    );
    let note = NoteDocument {
        id: id.clone(),
        title: title.clone(),
        icon: icon.clone(),
        cover: None,
        folder_id: folder_id.clone(),
        created_at: now_rfc3339.clone(),
        updated_at: now_rfc3339.clone(),
        properties: Some(NoteProperties::empty()),
        content: empty_doc(),
        canvas: None,
        extra,
    };
    let path = note_path(&workspace_path, &note.id)?;
    if path.exists() {
        return Err("Edition file already exists".to_string());
    }
    let payload = serde_json::to_vec_pretty(&note).map_err(|error| error.to_string())?;
    write_atomic(&path, &payload).map_err(|error| error.to_string())?;

    let meta = NoteMeta {
        id: id.clone(),
        title,
        icon,
        folder_id: folder_id.clone(),
        updated_at: now_rfc3339,
        extra: Default::default(),
    };
    if let Some(folder_id) = &folder_id {
        if !insert_note_in_folder(&mut manifest.tree, folder_id, meta) {
            let _ = std::fs::remove_file(&path);
            return Err("Target folder not found".to_string());
        }
    } else {
        manifest.root_order.push(id);
        manifest.root_notes.push(meta);
    }
    if let Err(error) = write_manifest(&workspace_path, &manifest) {
        let _ = std::fs::remove_file(&path);
        return Err(error);
    }
    let folder_path = note_index_module::folder_path_for_id(&manifest.tree, folder_id.as_deref());
    let _ = note_index_module::upsert_note_document(&workspace_path, &note, &folder_path);
    Ok(note)
}

#[cfg(test)]
mod tests {
    use super::{create_edition_impl, create_edition_impl_with_manifest_writer};
    use crate::commands::folder::{load_manifest, save_manifest};
    use crate::commands::note::note_path;
    use crate::commands::workspace::create_workspace_sync;

    #[test]
    fn create_edition_upgrades_schema_version_to_3_and_writes_valid_note() {
        let base = std::env::temp_dir().join(format!("nevo-edition-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).expect("create temp dir");
        let ws = base.join("ws");
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Edition WS".to_string(),
            "📘".to_string(),
            "mineral".to_string(),
        )
        .expect("create workspace");
        assert_eq!(
            load_manifest(&ws.to_string_lossy()).unwrap().schema_version,
            1
        );

        let created = create_edition_impl(
            ws.to_string_lossy().into_owned(),
            None,
            "My Book".to_string(),
            "📚".to_string(),
            "book".to_string(),
        )
        .expect("create edition");

        assert_eq!(
            load_manifest(&ws.to_string_lossy()).unwrap().schema_version,
            3
        );
        assert_eq!(
            created.extra.get("documentKind").and_then(|v| v.as_str()),
            Some("edition")
        );
        assert_eq!(
            created
                .extra
                .get("edition")
                .and_then(|v| v.get("version"))
                .and_then(|v| v.as_u64()),
            Some(1)
        );
        assert!(note_path(&ws.to_string_lossy(), &created.id)
            .unwrap()
            .is_file());

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn create_edition_upgrades_schema_version_from_2_to_3() {
        let base = std::env::temp_dir().join(format!("nevo-edition-v2-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).expect("create temp dir");
        let ws = base.join("ws");
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Edition WS".to_string(),
            "📘".to_string(),
            "mineral".to_string(),
        )
        .expect("create workspace");
        let mut manifest = load_manifest(&ws.to_string_lossy()).expect("load manifest");
        manifest.schema_version = 2;
        save_manifest(&ws.to_string_lossy(), &manifest).expect("set schema version 2");

        create_edition_impl(
            ws.to_string_lossy().into_owned(),
            None,
            "My Book".to_string(),
            "📚".to_string(),
            "book".to_string(),
        )
        .expect("create edition from schema 2 workspace");

        assert_eq!(
            load_manifest(&ws.to_string_lossy()).unwrap().schema_version,
            3
        );
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn create_edition_rejects_invalid_profile() {
        let base =
            std::env::temp_dir().join(format!("nevo-edition-invalid-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).expect("create temp dir");
        let ws = base.join("ws");
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Edition WS".to_string(),
            "📘".to_string(),
            "mineral".to_string(),
        )
        .expect("create workspace");

        let err = create_edition_impl(
            ws.to_string_lossy().into_owned(),
            None,
            "Bad".to_string(),
            "📚".to_string(),
            "unknown-profile".to_string(),
        )
        .expect_err("invalid profile should fail");
        assert!(err.contains("Unsupported edition profile"));
        assert_eq!(
            load_manifest(&ws.to_string_lossy()).unwrap().schema_version,
            1
        );

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn create_edition_removes_note_if_final_manifest_write_fails() {
        let base = std::env::temp_dir().join(format!(
            "nevo-edition-write-failure-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&base).expect("create temp dir");
        let ws = base.join("ws");
        create_workspace_sync(
            ws.to_string_lossy().into_owned(),
            "Edition WS".to_string(),
            "📘".to_string(),
            "mineral".to_string(),
        )
        .expect("create workspace");

        let mut writes = 0;
        let result = create_edition_impl_with_manifest_writer(
            ws.to_string_lossy().into_owned(),
            None,
            "My Book".to_string(),
            "📚".to_string(),
            "book".to_string(),
            |path, manifest| {
                writes += 1;
                if writes == 1 {
                    save_manifest(path, manifest)
                } else {
                    Err("injected manifest failure".to_string())
                }
            },
        );
        assert!(result.unwrap_err().contains("injected manifest failure"));
        assert_eq!(writes, 2);
        assert_eq!(
            load_manifest(&ws.to_string_lossy())
                .unwrap()
                .root_notes
                .len(),
            0
        );
        assert_eq!(std::fs::read_dir(ws.join("notes")).unwrap().count(), 0);

        let _ = std::fs::remove_dir_all(base);
    }
}
