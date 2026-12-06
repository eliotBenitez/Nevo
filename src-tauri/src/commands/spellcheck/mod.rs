//! Offline desktop spellchecking commands backed by `spellbook` (Hunspell).

pub mod catalog;
pub mod discovery;
pub mod download;
pub mod engine;
pub mod personal;

use crate::commands::path_utils::write_atomic;
use catalog::{default_ids_for_locale, find, Script, CATALOG};
use discovery::{
    dictionaries_dir, dictionary_source, downloaded_dir, resolve_dictionary, DictionarySource,
};
use engine::{check_blocks, suggest_word, SpellcheckBlockInput, SpellcheckBlockResult};
use personal::PersonalDictionary;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Manager, State};

const ENABLED_FILE: &str = "enabled.json";

#[derive(Default)]
pub struct SpellcheckState {
    dicts: RwLock<HashMap<String, Arc<spellbook::Dictionary>>>,
    personal: RwLock<Option<PersonalDictionary>>,
    enabled: RwLock<Option<Vec<String>>>,
    download_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellDictionaryInfo {
    pub id: String,
    pub locale: String,
    pub bytes: u64,
    pub source: DictionarySource,
    pub installed: bool,
    pub enabled: bool,
    pub bundled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryDownloadProgress {
    pub received: u64,
    pub total: u64,
}

#[derive(Serialize, Deserialize)]
struct EnabledFile {
    ids: Vec<String>,
}

struct DownloadSlot<'a>(&'a SpellcheckState);

impl Drop for DownloadSlot<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.0.download_cancel.lock() {
            *slot = None;
        }
    }
}

fn read_enabled_ids(base_dir: &Path, locale_hint: Option<&str>) -> Vec<String> {
    let path = base_dir.join(ENABLED_FILE);
    if let Ok(raw) = std::fs::read(&path) {
        if let Ok(parsed) = serde_json::from_slice::<EnabledFile>(&raw) {
            return parsed
                .ids
                .into_iter()
                .filter(|id| find(id).is_some())
                .collect();
        }
    }
    default_ids_for_locale(locale_hint)
}

fn write_enabled_ids(base_dir: &Path, ids: &[String]) -> Result<(), String> {
    std::fs::create_dir_all(base_dir).map_err(|_| "spellcheck_unavailable".to_string())?;
    let json = serde_json::to_vec(&EnabledFile { ids: ids.to_vec() })
        .map_err(|_| "spellcheck_unavailable".to_string())?;
    write_atomic(&base_dir.join(ENABLED_FILE), &json)
        .map_err(|_| "spellcheck_unavailable".to_string())
}

fn get_or_load_enabled(
    app: &AppHandle,
    state: &SpellcheckState,
    locale_hint: Option<&str>,
) -> Result<Vec<String>, String> {
    if let Ok(guard) = state.enabled.read() {
        if let Some(ids) = guard.as_ref() {
            return Ok(ids.clone());
        }
    }
    let dir = dictionaries_dir(app)?;
    let ids = read_enabled_ids(&dir, locale_hint);
    if let Ok(mut guard) = state.enabled.write() {
        *guard = Some(ids.clone());
    }
    Ok(ids)
}

fn get_or_load_personal(
    app: &AppHandle,
    state: &SpellcheckState,
) -> Result<PersonalDictionary, String> {
    if let Ok(guard) = state.personal.read() {
        if let Some(dict) = guard.as_ref() {
            return Ok(dict.clone());
        }
    }
    let dir = dictionaries_dir(app)?;
    let dict = PersonalDictionary::load(&dir)?;
    if let Ok(mut guard) = state.personal.write() {
        *guard = Some(dict.clone());
    }
    Ok(dict)
}

fn get_or_load_dict(
    app: &AppHandle,
    state: &SpellcheckState,
    id: &str,
) -> Option<Arc<spellbook::Dictionary>> {
    if let Ok(guard) = state.dicts.read() {
        if let Some(existing) = guard.get(id) {
            return Some(Arc::clone(existing));
        }
    }
    let entry = find(id)?;
    let resolved = resolve_dictionary(app, entry)?;
    let aff = std::fs::read_to_string(&resolved.aff_path).ok()?;
    let dic = std::fs::read_to_string(&resolved.dic_path).ok()?;
    let parsed = spellbook::Dictionary::new(&aff, &dic).ok()?;
    let arc = Arc::new(parsed);
    if let Ok(mut guard) = state.dicts.write() {
        guard.insert(id.to_string(), Arc::clone(&arc));
    }
    Some(arc)
}

fn active_dicts_by_script(
    app: &AppHandle,
    state: &SpellcheckState,
    locale_hint: Option<&str>,
) -> Result<HashMap<Script, Vec<Arc<spellbook::Dictionary>>>, String> {
    let enabled_ids = get_or_load_enabled(app, state, locale_hint)?;
    let mut by_script: HashMap<Script, Vec<Arc<spellbook::Dictionary>>> = HashMap::new();
    for id in enabled_ids {
        let Some(entry) = find(&id) else {
            continue;
        };
        if let Some(dict) = get_or_load_dict(app, state, &id) {
            by_script.entry(entry.script).or_default().push(dict);
        }
    }
    Ok(by_script)
}

fn build_dictionary_list(
    app: &AppHandle,
    state: &SpellcheckState,
    locale_hint: Option<&str>,
) -> Result<Vec<SpellDictionaryInfo>, String> {
    let enabled = get_or_load_enabled(app, state, locale_hint)?;
    Ok(CATALOG
        .iter()
        .map(|entry| {
            let source = dictionary_source(app, entry);
            let installed = source != DictionarySource::Missing;
            SpellDictionaryInfo {
                id: entry.id.to_string(),
                locale: entry.locale.to_string(),
                bytes: entry.total_bytes(),
                source,
                installed,
                enabled: installed && enabled.iter().any(|id| id == entry.id),
                bundled: entry.bundled,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn spellcheck_check_blocks(
    app: AppHandle,
    blocks: Vec<SpellcheckBlockInput>,
    locale_hint: Option<String>,
) -> Result<Vec<SpellcheckBlockResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        let dicts = active_dicts_by_script(&app, &state, locale_hint.as_deref())?;
        let personal = get_or_load_personal(&app, &state)?;
        Ok(check_blocks(&blocks, &dicts, &personal))
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_suggest(
    app: AppHandle,
    word: String,
    limit: Option<usize>,
    locale_hint: Option<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        let dicts = active_dicts_by_script(&app, &state, locale_hint.as_deref())?;
        Ok(suggest_word(&word, &dicts, limit.unwrap_or(6).min(12)))
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_dictionaries_list(
    app: AppHandle,
    locale_hint: Option<String>,
) -> Result<Vec<SpellDictionaryInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        build_dictionary_list(&app, &state, locale_hint.as_deref())
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_dictionary_set_enabled(
    app: AppHandle,
    id: String,
    enabled: bool,
    locale_hint: Option<String>,
) -> Result<Vec<SpellDictionaryInfo>, String> {
    let entry = find(&id).ok_or_else(|| "unknown_dictionary".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        if enabled && dictionary_source(&app, entry) == DictionarySource::Missing {
            return Err("dictionary_not_installed".to_string());
        }
        let mut ids = get_or_load_enabled(&app, &state, locale_hint.as_deref())?;
        if enabled {
            if !ids.iter().any(|existing| existing == &id) {
                ids.push(id.clone());
            }
        } else {
            ids.retain(|existing| existing != &id);
            if let Ok(mut guard) = state.dicts.write() {
                guard.remove(&id);
            }
        }
        let dir = dictionaries_dir(&app)?;
        write_enabled_ids(&dir, &ids)?;
        if let Ok(mut guard) = state.enabled.write() {
            *guard = Some(ids);
        }
        build_dictionary_list(&app, &state, locale_hint.as_deref())
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_dictionary_download(
    app: AppHandle,
    state: State<'_, SpellcheckState>,
    id: String,
    on_progress: tauri::ipc::Channel<DictionaryDownloadProgress>,
) -> Result<(), String> {
    let entry = find(&id).ok_or_else(|| "unknown_dictionary".to_string())?;
    let base_dir = dictionaries_dir(&app)?;
    let cancel = {
        let mut slot = state
            .download_cancel
            .lock()
            .map_err(|_| "download_failed".to_string())?;
        if slot.is_some() {
            return Err("download_in_progress".to_string());
        }
        let flag = Arc::new(AtomicBool::new(false));
        *slot = Some(Arc::clone(&flag));
        flag
    };
    let _slot = DownloadSlot(state.inner());

    download::download(entry, &base_dir, &cancel, |received, total| {
        let _ = on_progress.send(DictionaryDownloadProgress { received, total });
    })
    .await?;

    if let Ok(mut guard) = state.dicts.write() {
        guard.remove(&id);
    }
    Ok(())
}

#[tauri::command]
pub async fn spellcheck_dictionary_cancel_download(
    state: State<'_, SpellcheckState>,
) -> Result<(), String> {
    let slot = state
        .download_cancel
        .lock()
        .map_err(|_| "download_failed".to_string())?;
    if let Some(flag) = slot.as_ref() {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
pub async fn spellcheck_dictionary_delete(app: AppHandle, id: String) -> Result<(), String> {
    let entry = find(&id).ok_or_else(|| "unknown_dictionary".to_string())?;
    if entry.bundled {
        return Err("dictionary_bundled".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        let base_dir = dictionaries_dir(&app)?;
        let dict_dir = downloaded_dir(&base_dir, &id);
        if dict_dir.exists() {
            std::fs::remove_dir_all(&dict_dir).map_err(|_| "delete_failed".to_string())?;
        }
        if let Ok(mut guard) = state.dicts.write() {
            guard.remove(&id);
        }
        if dictionary_source(&app, entry) == DictionarySource::Missing {
            let mut ids = get_or_load_enabled(&app, &state, None)?;
            if ids.iter().any(|existing| existing == &id) {
                ids.retain(|existing| existing != &id);
                write_enabled_ids(&base_dir, &ids)?;
                if let Ok(mut guard) = state.enabled.write() {
                    *guard = Some(ids);
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_personal_dict_list(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        Ok(get_or_load_personal(&app, &state)?.list())
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_personal_dict_add(
    app: AppHandle,
    word: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        let dir = dictionaries_dir(&app)?;
        let mut dict = get_or_load_personal(&app, &state)?;
        if dict.add(&word) {
            dict.save(&dir)?;
            if let Ok(mut guard) = state.personal.write() {
                *guard = Some(dict.clone());
            }
        }
        Ok(dict.list())
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}

#[tauri::command]
pub async fn spellcheck_personal_dict_remove(
    app: AppHandle,
    word: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellcheckState>();
        let dir = dictionaries_dir(&app)?;
        let mut dict = get_or_load_personal(&app, &state)?;
        if dict.remove(&word) {
            dict.save(&dir)?;
            if let Ok(mut guard) = state.personal.write() {
                *guard = Some(dict.clone());
            }
        }
        Ok(dict.list())
    })
    .await
    .map_err(|_| "spellcheck_unavailable".to_string())?
}
