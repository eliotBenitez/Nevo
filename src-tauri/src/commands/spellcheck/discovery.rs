//! Resolves `.aff` and `.dic` files for a catalog entry in priority order:
//! downloaded user copy -> bundled app resource -> system Hunspell directories.

use super::catalog::DictionaryEntry;
use crate::logging::{logger, LogContext};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DictionarySource {
    Downloaded,
    Bundled,
    System,
    Missing,
}

#[derive(Debug, Clone)]
pub struct ResolvedDictionary {
    pub source: DictionarySource,
    pub aff_path: PathBuf,
    pub dic_path: PathBuf,
}

pub fn dictionaries_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("dictionaries"))
        .map_err(|_| "spellcheck_unavailable".to_string())
}

pub fn downloaded_dir(base_dir: &Path, id: &str) -> PathBuf {
    base_dir.join(id)
}

pub fn is_downloaded(base_dir: &Path, entry: &DictionaryEntry) -> bool {
    let dir = downloaded_dir(base_dir, entry.id);
    let aff = dir.join(format!("{}.aff", entry.id));
    let dic = dir.join(format!("{}.dic", entry.id));
    std::fs::metadata(&aff).is_ok_and(|m| m.is_file() && m.len() == entry.aff_bytes)
        && std::fs::metadata(&dic).is_ok_and(|m| m.is_file() && m.len() == entry.dic_bytes)
}

fn bundled_paths(app: &AppHandle, entry: &DictionaryEntry) -> Option<(PathBuf, PathBuf)> {
    if !entry.bundled {
        return None;
    }
    let aff = app
        .path()
        .resolve(
            format!("dictionaries/{}.aff", entry.id),
            tauri::path::BaseDirectory::Resource,
        )
        .ok()?;
    let dic = app
        .path()
        .resolve(
            format!("dictionaries/{}.dic", entry.id),
            tauri::path::BaseDirectory::Resource,
        )
        .ok()?;
    if aff.is_file() && dic.is_file() {
        Some((aff, dic))
    } else {
        None
    }
}

fn system_hunspell_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "linux")]
    {
        dirs.push(PathBuf::from("/usr/share/hunspell"));
        dirs.push(PathBuf::from("/usr/share/myspell/dicts"));
        dirs.push(PathBuf::from("/usr/share/myspell"));
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join(".local/share/hunspell"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join("Library/Spelling"));
        }
        dirs.push(PathBuf::from("/Library/Spelling"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("LOCALAPPDATA") {
            dirs.push(PathBuf::from(appdata).join("hunspell"));
        }
        if let Ok(program_data) = std::env::var("ProgramData") {
            dirs.push(PathBuf::from(program_data).join("hunspell"));
        }
    }
    dirs
}

fn is_valid_utf8_file(path: &Path) -> bool {
    std::fs::read(path)
        .ok()
        .is_some_and(|bytes| std::str::from_utf8(&bytes).is_ok())
}

fn find_system_pair(id: &str, dirs: &[PathBuf]) -> Option<(PathBuf, PathBuf)> {
    for dir in dirs {
        let aff = dir.join(format!("{id}.aff"));
        let dic = dir.join(format!("{id}.dic"));
        if aff.is_file() && dic.is_file() {
            if is_valid_utf8_file(&aff) && is_valid_utf8_file(&dic) {
                return Some((aff, dic));
            }
            let _ = logger().warn(
                "tauri.spellcheck",
                "system_dict_non_utf8",
                &format!(
                    "Skipping non-UTF-8 system dictionary {id} in {}",
                    dir.display()
                ),
                false,
                LogContext::default(),
            );
        }
    }
    None
}

pub fn resolve_dictionary(app: &AppHandle, entry: &DictionaryEntry) -> Option<ResolvedDictionary> {
    if let Ok(base_dir) = dictionaries_dir(app) {
        if is_downloaded(&base_dir, entry) {
            let dir = downloaded_dir(&base_dir, entry.id);
            return Some(ResolvedDictionary {
                source: DictionarySource::Downloaded,
                aff_path: dir.join(format!("{}.aff", entry.id)),
                dic_path: dir.join(format!("{}.dic", entry.id)),
            });
        }
    }

    if let Some((aff_path, dic_path)) = bundled_paths(app, entry) {
        return Some(ResolvedDictionary {
            source: DictionarySource::Bundled,
            aff_path,
            dic_path,
        });
    }

    let dirs = system_hunspell_dirs();
    if let Some((aff_path, dic_path)) = find_system_pair(entry.id, &dirs) {
        return Some(ResolvedDictionary {
            source: DictionarySource::System,
            aff_path,
            dic_path,
        });
    }

    None
}

pub fn dictionary_source(app: &AppHandle, entry: &DictionaryEntry) -> DictionarySource {
    resolve_dictionary(app, entry).map_or(DictionarySource::Missing, |r| r.source)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("nevo-disc-{label}-{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn system_pair_skips_non_utf8_and_finds_utf8() {
        let bad_dir = temp_dir("bad");
        std::fs::write(bad_dir.join("ru_RU.aff"), &[0xFF, 0xFE, 0x80]).unwrap();
        std::fs::write(bad_dir.join("ru_RU.dic"), b"1\ntest\n").unwrap();

        let good_dir = temp_dir("good");
        std::fs::write(good_dir.join("ru_RU.aff"), "SET UTF-8\n").unwrap();
        std::fs::write(good_dir.join("ru_RU.dic"), "1\nпривет\n").unwrap();

        let found = find_system_pair("ru_RU", &[bad_dir.clone(), good_dir.clone()]);
        assert_eq!(
            found,
            Some((good_dir.join("ru_RU.aff"), good_dir.join("ru_RU.dic")))
        );

        let _ = std::fs::remove_dir_all(bad_dir);
        let _ = std::fs::remove_dir_all(good_dir);
    }
}
