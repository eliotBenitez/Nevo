//! Pure spellcheck engine: Unicode word tokenization with UTF-16 offsets,
//! script classification, multi-dictionary checking and suggestions.

use super::catalog::Script;
use super::personal::PersonalDictionary;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellcheckBlockInput {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SpellErrorSpan {
    pub from: usize,
    pub to: usize,
    pub word: String,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SpellcheckBlockResult {
    pub id: String,
    pub errors: Vec<SpellErrorSpan>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Token<'a> {
    pub word: &'a str,
    pub from_utf16: usize,
    pub to_utf16: usize,
}

fn is_word_connector(c: char) -> bool {
    matches!(c, '-' | '\'' | '’')
}

fn is_latin(c: char) -> bool {
    c.is_ascii_alphabetic() || ('\u{00C0}'..='\u{024F}').contains(&c)
}

fn is_cyrillic(c: char) -> bool {
    ('\u{0400}'..='\u{04FF}').contains(&c) || ('\u{0500}'..='\u{052F}').contains(&c)
}

pub fn classify_script(word: &str) -> Option<Script> {
    let mut has_latin = false;
    let mut has_cyrillic = false;
    for c in word.chars() {
        if !c.is_alphabetic() {
            continue;
        }
        if is_latin(c) {
            has_latin = true;
        } else if is_cyrillic(c) {
            has_cyrillic = true;
        } else {
            return None;
        }
        if has_latin && has_cyrillic {
            return None;
        }
    }
    match (has_latin, has_cyrillic) {
        (true, false) => Some(Script::Latin),
        (false, true) => Some(Script::Cyrillic),
        _ => None,
    }
}

fn should_skip_token(word: &str, text: &str, byte_start: usize, byte_end: usize) -> bool {
    if word.chars().count() < 2 {
        return true;
    }

    // Skip tokens adjacent to URL/email delimiters or containing underscores/digits.
    let prev_char = text[..byte_start].chars().next_back();
    let next_char = text[byte_end..].chars().next();
    if matches!(prev_char, Some('@' | '/' | ':' | '_'))
        || matches!(next_char, Some('@' | '_' | '/'))
    {
        return true;
    }
    // Skip domain suffixes like `.com` / `.ru` inside `example.com` or `user@mail.ru`.
    if prev_char == Some('.') {
        let before_dot = &text[..byte_start - 1];
        if let Some(segment) = before_dot.split_whitespace().next_back() {
            if segment.contains('@')
                || segment.contains("://")
                || segment.starts_with("www.")
                || segment
                    .chars()
                    .all(|c| c.is_alphanumeric() || c == '-' || c == '.')
            {
                return true;
            }
        }
    }
    if word.contains('_') || word.chars().any(|c| c.is_ascii_digit()) {
        return true;
    }

    // Skip URL prefixes (`https`, `http`, `www` followed by `://` or `.`).
    if (word.eq_ignore_ascii_case("http") || word.eq_ignore_ascii_case("https"))
        && text[byte_end..].starts_with("://")
    {
        return true;
    }
    if word.eq_ignore_ascii_case("www") && text[byte_end..].starts_with('.') {
        return true;
    }

    // Skip short ALL-CAPS acronyms (e.g., API, JSON, CSS, HTML).
    let alpha_count = word.chars().filter(|c| c.is_alphabetic()).count();
    if alpha_count <= 4
        && word
            .chars()
            .filter(|c| c.is_alphabetic())
            .all(|c| c.is_uppercase())
    {
        return true;
    }

    // Skip camelCase / PascalCase identifiers (e.g., useEditorCore, noteId).
    let mut saw_lower = false;
    let mut saw_internal_upper = false;
    for (idx, c) in word.chars().enumerate() {
        if c.is_lowercase() {
            saw_lower = true;
        } else if c.is_uppercase() && idx > 0 && saw_lower {
            saw_internal_upper = true;
            break;
        }
    }
    if saw_internal_upper {
        return true;
    }

    false
}

/// Tokenizes `text` into candidate words with UTF-16 code-unit spans matching
/// JavaScript / ProseMirror string indices.
pub fn tokenize_words(text: &str) -> Vec<Token<'_>> {
    let mut tokens = Vec::new();
    let mut iter = text.char_indices().peekable();
    let mut utf16_pos: usize = 0;

    while let Some(&(byte_idx, ch)) = iter.peek() {
        if !ch.is_alphabetic() {
            iter.next();
            utf16_pos += ch.len_utf16();
            continue;
        }

        let token_byte_start = byte_idx;
        let token_utf16_start = utf16_pos;
        let mut token_byte_end = byte_idx + ch.len_utf8();
        let mut token_utf16_end = utf16_pos + ch.len_utf16();

        iter.next();
        utf16_pos += ch.len_utf16();

        while let Some(&(next_byte, next_ch)) = iter.peek() {
            if next_ch.is_alphabetic() || next_ch.is_ascii_digit() || next_ch == '_' {
                token_byte_end = next_byte + next_ch.len_utf8();
                token_utf16_end += next_ch.len_utf16();
                iter.next();
                utf16_pos += next_ch.len_utf16();
                continue;
            }
            if is_word_connector(next_ch) {
                // Only keep hyphen/apostrophe if immediately followed by an alphabetic char.
                let after = &text[next_byte + next_ch.len_utf8()..];
                if after.chars().next().is_some_and(|c| c.is_alphabetic()) {
                    token_byte_end = next_byte + next_ch.len_utf8();
                    token_utf16_end += next_ch.len_utf16();
                    iter.next();
                    utf16_pos += next_ch.len_utf16();
                    continue;
                }
            }
            break;
        }

        let word = &text[token_byte_start..token_byte_end];
        if !should_skip_token(word, text, token_byte_start, token_byte_end) {
            tokens.push(Token {
                word,
                from_utf16: token_utf16_start,
                to_utf16: token_utf16_end,
            });
        }
    }

    tokens
}

fn check_word_in_dicts(word: &str, dicts: &[Arc<spellbook::Dictionary>]) -> bool {
    if dicts.iter().any(|d| d.check(word)) {
        return true;
    }
    // Accept hyphenated compounds if every part is valid (e.g., "well-known", "что-то").
    if word.contains('-') {
        let parts: Vec<&str> = word.split('-').collect();
        if parts.len() >= 2
            && parts
                .iter()
                .all(|p| !p.is_empty() && dicts.iter().any(|d| d.check(p)))
        {
            return true;
        }
    }
    false
}

pub fn check_blocks(
    blocks: &[SpellcheckBlockInput],
    dicts_by_script: &HashMap<Script, Vec<Arc<spellbook::Dictionary>>>,
    personal: &PersonalDictionary,
) -> Vec<SpellcheckBlockResult> {
    blocks
        .iter()
        .map(|block| {
            let mut errors = Vec::new();
            for token in tokenize_words(&block.text) {
                if personal.contains(token.word) {
                    continue;
                }
                let Some(script) = classify_script(token.word) else {
                    continue;
                };
                let Some(dicts) = dicts_by_script.get(&script) else {
                    continue;
                };
                if dicts.is_empty() {
                    continue;
                }
                if !check_word_in_dicts(token.word, dicts) {
                    errors.push(SpellErrorSpan {
                        from: token.from_utf16,
                        to: token.to_utf16,
                        word: token.word.to_string(),
                    });
                }
            }
            SpellcheckBlockResult {
                id: block.id.clone(),
                errors,
            }
        })
        .collect()
}

pub fn suggest_word(
    word: &str,
    dicts_by_script: &HashMap<Script, Vec<Arc<spellbook::Dictionary>>>,
    limit: usize,
) -> Vec<String> {
    let trimmed = word.trim();
    if trimmed.is_empty() || limit == 0 {
        return Vec::new();
    }
    let Some(script) = classify_script(trimmed) else {
        return Vec::new();
    };
    let Some(dicts) = dicts_by_script.get(&script) else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut results = Vec::new();
    let mut buf = Vec::new();

    for dict in dicts {
        buf.clear();
        dict.suggest(trimmed, &mut buf);
        for candidate in &buf {
            if seen.insert(candidate.clone()) {
                results.push(candidate.clone());
                if results.len() >= limit {
                    return results;
                }
            }
        }
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn load_bundled_dict(id: &str) -> Option<Arc<spellbook::Dictionary>> {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/dictionaries");
        let aff = std::fs::read_to_string(base.join(format!("{id}.aff"))).ok()?;
        let dic = std::fs::read_to_string(base.join(format!("{id}.dic"))).ok()?;
        if aff.trim().is_empty() || dic.trim().is_empty() {
            return None;
        }
        spellbook::Dictionary::new(&aff, &dic).ok().map(Arc::new)
    }

    #[test]
    fn tokenize_tracks_utf16_offsets_across_emojis_and_cyrillic() {
        // '😀' is 4 UTF-8 bytes, 2 UTF-16 code units.
        let text = "😀 превет world";
        let tokens = tokenize_words(text);
        assert_eq!(tokens.len(), 2);
        assert_eq!(tokens[0].word, "превет");
        assert_eq!((tokens[0].from_utf16, tokens[0].to_utf16), (3, 9));
        assert_eq!(tokens[1].word, "world");
        assert_eq!((tokens[1].from_utf16, tokens[1].to_utf16), (10, 15));
    }

    #[test]
    fn tokenize_skips_urls_emails_acronyms_and_camel_case() {
        let text = "API https://example.com test@mail.ru useEditorCore v2 badwrd";
        let words: Vec<&str> = tokenize_words(text).into_iter().map(|t| t.word).collect();
        assert_eq!(words, vec!["badwrd"]);
    }

    #[test]
    fn check_blocks_and_suggest_with_bundled_dictionaries() {
        let Some(en) = load_bundled_dict("en_US") else {
            return;
        };
        let Some(ru) = load_bundled_dict("ru_RU") else {
            return;
        };

        let mut map = HashMap::new();
        map.insert(Script::Latin, vec![en]);
        map.insert(Script::Cyrillic, vec![ru]);

        let mut personal = PersonalDictionary::default();
        personal.add("NevoNote");

        let blocks = vec![SpellcheckBlockInput {
            id: "b1".to_string(),
            text: "Hello wrld, превет мир and NevoNote!".to_string(),
        }];

        let res = check_blocks(&blocks, &map, &personal);
        assert_eq!(res.len(), 1);
        let err_words: Vec<&str> = res[0].errors.iter().map(|e| e.word.as_str()).collect();
        assert_eq!(err_words, vec!["wrld", "превет"]);

        let en_suggestions = suggest_word("wrld", &map, 5);
        assert!(en_suggestions.iter().any(|s| s == "world"));

        let ru_suggestions = suggest_word("превет", &map, 5);
        assert!(ru_suggestions.iter().any(|s| s == "привет"));
    }

    #[test]
    fn skips_scripts_without_active_dictionary() {
        let Some(ru) = load_bundled_dict("ru_RU") else {
            return;
        };
        let mut map = HashMap::new();
        map.insert(Script::Cyrillic, vec![ru]);

        let blocks = vec![SpellcheckBlockInput {
            id: "b1".to_string(),
            text: "English wrld превет".to_string(),
        }];
        let res = check_blocks(&blocks, &map, &PersonalDictionary::default());
        let err_words: Vec<&str> = res[0].errors.iter().map(|e| e.word.as_str()).collect();
        assert_eq!(err_words, vec!["превет"]);
    }
}
