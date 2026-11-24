//! App-wide personal dictionary stored in `<app_data_dir>/dictionaries/personal.txt`.

use crate::commands::path_utils::write_atomic;
use std::collections::{BTreeSet, HashSet};
use std::path::Path;

const PERSONAL_FILE: &str = "personal.txt";

#[derive(Debug, Default, Clone)]
pub struct PersonalDictionary {
    words: BTreeSet<String>,
    lower: HashSet<String>,
}

impl PersonalDictionary {
    pub fn from_words<I: IntoIterator<Item = String>>(iter: I) -> Self {
        let mut dict = Self::default();
        for raw in iter {
            if let Some(clean) = normalize_word(&raw) {
                dict.lower.insert(clean.to_lowercase());
                dict.words.insert(clean);
            }
        }
        dict
    }

    pub fn load(base_dir: &Path) -> Result<Self, String> {
        let path = base_dir.join(PERSONAL_FILE);
        match std::fs::read_to_string(&path) {
            Ok(content) => Ok(Self::from_words(content.lines().map(ToString::to_string))),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(_) => Err("personal_dict_read_failed".to_string()),
        }
    }

    pub fn save(&self, base_dir: &Path) -> Result<(), String> {
        std::fs::create_dir_all(base_dir).map_err(|_| "personal_dict_write_failed".to_string())?;
        let mut body = self.words.iter().cloned().collect::<Vec<_>>().join("\n");
        if !body.is_empty() {
            body.push('\n');
        }
        write_atomic(&base_dir.join(PERSONAL_FILE), body.as_bytes())
            .map_err(|_| "personal_dict_write_failed".to_string())
    }

    pub fn contains(&self, word: &str) -> bool {
        let trimmed = word.trim();
        if trimmed.is_empty() {
            return false;
        }
        self.words.contains(trimmed) || self.lower.contains(&trimmed.to_lowercase())
    }

    pub fn add(&mut self, word: &str) -> bool {
        let Some(clean) = normalize_word(word) else {
            return false;
        };
        let lower = clean.to_lowercase();
        let inserted = self.words.insert(clean);
        self.lower.insert(lower);
        inserted
    }

    pub fn remove(&mut self, word: &str) -> bool {
        let Some(clean) = normalize_word(word) else {
            return false;
        };
        let target_lower = clean.to_lowercase();
        let before = self.words.len();
        self.words
            .retain(|w| w != &clean && w.to_lowercase() != target_lower);
        self.lower = self.words.iter().map(|w| w.to_lowercase()).collect();
        self.words.len() != before
    }

    pub fn list(&self) -> Vec<String> {
        self.words.iter().cloned().collect()
    }
}

fn normalize_word(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return None;
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    Some(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn personal_dict_roundtrip_and_case_insensitive_lookup() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("nevo-personal-test-{nanos}"));

        let mut dict = PersonalDictionary::load(&dir).unwrap();
        assert!(dict.list().is_empty());

        assert!(dict.add("  NevoNote "));
        assert!(dict.add("нейросеть"));
        assert!(!dict.add("bad word"));
        assert!(dict.contains("nevonote"));
        assert!(dict.contains("Нейросеть"));

        dict.save(&dir).unwrap();
        let reloaded = PersonalDictionary::load(&dir).unwrap();
        assert_eq!(reloaded.list(), vec!["NevoNote", "нейросеть"]);

        let mut mutable = reloaded;
        assert!(mutable.remove("nevonote"));
        assert!(!mutable.contains("NevoNote"));
        assert_eq!(mutable.list(), vec!["нейросеть"]);

        let _ = std::fs::remove_dir_all(dir);
    }
}
