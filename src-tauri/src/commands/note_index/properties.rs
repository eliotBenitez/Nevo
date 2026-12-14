use std::collections::HashMap;

use rusqlite::ToSql;
use serde::{Deserialize, Serialize};

use super::query::escape_like;
use crate::commands::path_utils::normalize_workspace_path;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePropertyFacet {
    pub key: String,
    pub prop_type: String,
    pub values: Vec<String>,
    pub count: usize,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PropertySearchFilter {
    pub key: String,
    pub value: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PropertySearchMatch {
    pub note_id: String,
    pub title: String,
    pub icon: String,
    pub folder_path: String,
    pub matched_pairs: Vec<String>,
}

#[tauri::command]
pub async fn list_workspace_property_facets(
    workspace_path: String,
) -> Result<Vec<WorkspacePropertyFacet>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        list_workspace_property_facets_impl(workspace_path)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn list_workspace_property_facets_impl(
    workspace_path: String,
) -> Result<Vec<WorkspacePropertyFacet>, String> {
    let workspace = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace.to_string_lossy().into_owned();
    let connection = super::index::open_backfilled_notes_index(&workspace, &workspace_path)?;

    let mut stmt = connection
        .prepare(
            "SELECT MIN(prop_key), prop_key_lower, MIN(prop_type), MIN(value_text), COUNT(DISTINCT note_id) AS cnt
             FROM note_properties
             GROUP BY prop_key_lower, value_text_lower
             ORDER BY cnt DESC, prop_key_lower ASC",
        )
        .map_err(|error| error.to_string())?;

    struct FacetAcc {
        key: String,
        prop_type: String,
        values: Vec<String>,
        count: usize,
    }

    let mut map: HashMap<String, FacetAcc> = HashMap::new();
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|error| error.to_string())?;

    for row in rows {
        let (key, key_lower, prop_type, value_text) = row.map_err(|error| error.to_string())?;
        let acc = map.entry(key_lower).or_insert_with(|| FacetAcc {
            key,
            prop_type,
            values: Vec::new(),
            count: 0,
        });
        if !value_text.is_empty() && acc.values.len() < 50 && !acc.values.contains(&value_text) {
            acc.values.push(value_text);
        }
    }

    let mut count_stmt = connection
        .prepare(
            "SELECT prop_key_lower, COUNT(DISTINCT note_id) FROM note_properties GROUP BY prop_key_lower",
        )
        .map_err(|error| error.to_string())?;
    let count_rows = count_stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as usize))
        })
        .map_err(|error| error.to_string())?;
    for row in count_rows {
        let (key_lower, distinct_count) = row.map_err(|error| error.to_string())?;
        if let Some(acc) = map.get_mut(&key_lower) {
            acc.count = distinct_count;
        }
    }

    let mut facets: Vec<(String, WorkspacePropertyFacet)> = map
        .into_iter()
        .map(|(k_lower, acc)| {
            (
                k_lower,
                WorkspacePropertyFacet {
                    key: acc.key,
                    prop_type: acc.prop_type,
                    values: acc.values,
                    count: acc.count,
                },
            )
        })
        .collect();

    facets.sort_by(|a, b| b.1.count.cmp(&a.1.count).then_with(|| a.0.cmp(&b.0)));
    Ok(facets.into_iter().map(|(_, f)| f).collect())
}

#[tauri::command]
pub async fn search_notes_by_properties(
    workspace_path: String,
    filters: Vec<PropertySearchFilter>,
    limit: Option<usize>,
) -> Result<Vec<PropertySearchMatch>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search_notes_by_properties_impl(workspace_path, filters, limit)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn search_notes_by_properties_impl(
    workspace_path: String,
    filters: Vec<PropertySearchFilter>,
    limit: Option<usize>,
) -> Result<Vec<PropertySearchMatch>, String> {
    let cleaned: Vec<(String, String, String)> = filters
        .into_iter()
        .filter_map(|f| {
            let raw_k = f.key.trim().to_string();
            if raw_k.is_empty() {
                return None;
            }
            let k_lower = raw_k.to_lowercase();
            let v_lower = f.value.trim().to_lowercase();
            Some((raw_k, k_lower, v_lower))
        })
        .collect();

    if cleaned.is_empty() {
        return Ok(Vec::new());
    }

    let workspace = normalize_workspace_path(&workspace_path)?;
    let workspace_path = workspace.to_string_lossy().into_owned();
    let connection = super::index::open_backfilled_notes_index(&workspace, &workspace_path)?;

    let mut clauses: Vec<String> = Vec::with_capacity(cleaned.len());
    let mut params: Vec<Box<dyn ToSql>> = Vec::new();
    let mut display_pairs: Vec<String> = Vec::with_capacity(cleaned.len());

    for (raw_k, k_lower, v_lower) in &cleaned {
        display_pairs.push(if v_lower.is_empty() {
            raw_k.clone()
        } else {
            format!("{raw_k}: {v_lower}")
        });

        let like = format!("%{}%", escape_like(v_lower));
        match k_lower.as_str() {
            "type" | "тип" => {
                if v_lower.is_empty() {
                    clauses.push(
                        "(n.note_type IS NOT NULL OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ?))".to_string(),
                    );
                    params.push(Box::new(k_lower.clone()));
                } else {
                    clauses.push(
                        "(LOWER(COALESCE(n.note_type, '')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ? AND p.value_text_lower LIKE ? ESCAPE '\\'))".to_string(),
                    );
                    params.push(Box::new(like.clone()));
                    params.push(Box::new(k_lower.clone()));
                    params.push(Box::new(like));
                }
            }
            "status" | "статус" => {
                if v_lower.is_empty() {
                    clauses.push(
                        "(n.status IS NOT NULL OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ?))".to_string(),
                    );
                    params.push(Box::new(k_lower.clone()));
                } else {
                    clauses.push(
                        "(LOWER(COALESCE(n.status, '')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ? AND p.value_text_lower LIKE ? ESCAPE '\\'))".to_string(),
                    );
                    params.push(Box::new(like.clone()));
                    params.push(Box::new(k_lower.clone()));
                    params.push(Box::new(like));
                }
            }
            "date" | "дата" => {
                if v_lower.is_empty() {
                    clauses.push(
                        "(n.date IS NOT NULL OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ?))".to_string(),
                    );
                    params.push(Box::new(k_lower.clone()));
                } else {
                    clauses.push(
                        "(LOWER(COALESCE(n.date, '')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ? AND p.value_text_lower LIKE ? ESCAPE '\\'))".to_string(),
                    );
                    params.push(Box::new(like.clone()));
                    params.push(Box::new(k_lower.clone()));
                    params.push(Box::new(like));
                }
            }
            "tag" | "tags" | "тег" | "теги" => {
                if v_lower.is_empty() {
                    clauses.push(
                        "(EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.note_id) OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ?))".to_string(),
                    );
                    params.push(Box::new(k_lower.clone()));
                } else {
                    clauses.push(
                        "(EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.note_id AND t.tag_lower LIKE ? ESCAPE '\\') OR EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ? AND p.value_text_lower LIKE ? ESCAPE '\\'))".to_string(),
                    );
                    params.push(Box::new(like.clone()));
                    params.push(Box::new(k_lower.clone()));
                    params.push(Box::new(like));
                }
            }
            _ => {
                if v_lower.is_empty() {
                    clauses.push(
                        "EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ?)".to_string(),
                    );
                    params.push(Box::new(k_lower.clone()));
                } else {
                    clauses.push(
                        "EXISTS (SELECT 1 FROM note_properties p WHERE p.note_id = n.note_id AND p.prop_key_lower = ? AND p.value_text_lower LIKE ? ESCAPE '\\')".to_string(),
                    );
                    params.push(Box::new(k_lower.clone()));
                    params.push(Box::new(like));
                }
            }
        }
    }

    let limit_clause = match limit {
        Some(0) => return Ok(Vec::new()),
        Some(n) => format!(" LIMIT {}", n.min(500)),
        None => " LIMIT 40".to_string(),
    };
    let sql = format!(
        "SELECT n.note_id, n.title, n.icon, n.folder_path
         FROM notes_index n
         WHERE {}
         ORDER BY n.updated_at DESC{}",
        clauses.join(" AND "),
        limit_clause
    );

    let mut stmt = connection
        .prepare(&sql)
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map(
            rusqlite::params_from_iter(params.iter().map(|v| v.as_ref())),
            |row| {
                Ok(PropertySearchMatch {
                    note_id: row.get(0)?,
                    title: row.get(1)?,
                    icon: row.get(2)?,
                    folder_path: row.get(3)?,
                    matched_pairs: display_pairs.clone(),
                })
            },
        )
        .map_err(|error| error.to_string())?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|error| error.to_string())?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::note::{NoteProperties, NoteStatus, NoteType};
    use crate::commands::note_index::index::upsert_note_document;
    use crate::commands::note_index::schema::{mark_backfilled, open_notes_index};
    use crate::commands::workspace::create_workspace_sync;

    struct TestWorkspace(std::path::PathBuf);

    impl TestWorkspace {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("nevo-note-props-test-{}", uuid::Uuid::new_v4()));
            let _ = create_workspace_sync(
                root.to_string_lossy().into_owned(),
                "Test".to_string(),
                "N".to_string(),
                "violet".to_string(),
            )
            .expect("create workspace");
            Self(root)
        }

        fn path_string(&self) -> String {
            self.0.to_string_lossy().into_owned()
        }
    }

    impl Drop for TestWorkspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn indexes_custom_properties_and_searches_by_facets_and_filters() {
        let workspace = TestWorkspace::new();
        let path = workspace.path_string();

        let mut note_a = crate::commands::note::create_note_impl(
            path.clone(),
            None,
            "Alpha Spec".to_string(),
            "📄".to_string(),
        )
        .expect("create note A");
        let mut extra_a = serde_json::Map::new();
        extra_a.insert(
            "custom".to_string(),
            serde_json::json!([
                { "id": "p1", "key": "Приоритет", "type": "text", "value": "высокий" },
                { "id": "p2", "key": "Стек", "type": "multi_select", "value": ["Rust", "Vue"] },
                { "id": "p3", "key": "Оценка", "type": "number", "value": 8 }
            ]),
        );
        note_a.properties = Some(NoteProperties {
            note_type: Some(NoteType::Project),
            tags: vec!["Важное".to_string()],
            date: None,
            status: Some(NoteStatus::Active),
            extra: extra_a,
        });
        upsert_note_document(&path, &note_a, "").expect("upsert note A");

        let mut note_b = crate::commands::note::create_note_impl(
            path.clone(),
            None,
            "Beta Note".to_string(),
            "📄".to_string(),
        )
        .expect("create note B");
        let mut extra_b = serde_json::Map::new();
        extra_b.insert(
            "custom".to_string(),
            serde_json::json!([
                { "id": "p1", "key": "Приоритет", "type": "text", "value": "низкий" }
            ]),
        );
        note_b.properties = Some(NoteProperties {
            note_type: Some(NoteType::Note),
            tags: vec![],
            date: None,
            status: Some(NoteStatus::Draft),
            extra: extra_b,
        });
        upsert_note_document(&path, &note_b, "").expect("upsert note B");
        let conn = open_notes_index(std::path::Path::new(&path)).expect("open index");
        mark_backfilled(&conn).expect("mark backfilled");
        drop(conn);

        let facets = list_workspace_property_facets_impl(path.clone()).expect("facets");
        assert!(facets.iter().any(|f| f.key == "Приоритет" && f.count == 2));
        let stack_facet = facets.iter().find(|f| f.key == "Стек").expect("Стек facet");
        assert_eq!(stack_facet.count, 1);
        assert!(stack_facet.values.contains(&"Rust".to_string()));
        assert!(stack_facet.values.contains(&"Vue".to_string()));

        // Поиск по пользовательскому свойству + multi_select + встроенному status + кириллическому тегу с заглавной
        let matches = search_notes_by_properties_impl(
            path.clone(),
            vec![
                PropertySearchFilter {
                    key: "приоритет".to_string(),
                    value: "выс".to_string(),
                },
                PropertySearchFilter {
                    key: "стек".to_string(),
                    value: "rust".to_string(),
                },
                PropertySearchFilter {
                    key: "status".to_string(),
                    value: "active".to_string(),
                },
                PropertySearchFilter {
                    key: "тег".to_string(),
                    value: "важ".to_string(),
                },
            ],
            None,
        )
        .expect("search by properties");

        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].note_id, note_a.id);

        let zero_limit = search_notes_by_properties_impl(
            path,
            vec![PropertySearchFilter {
                key: "status".to_string(),
                value: "active".to_string(),
            }],
            Some(0),
        )
        .expect("zero limit search");
        assert!(zero_limit.is_empty());
    }
}
