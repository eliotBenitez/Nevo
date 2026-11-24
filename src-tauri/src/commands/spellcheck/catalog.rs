//! Pinned Hunspell dictionary catalog. The SHA-256 and byte sizes are the
//! integrity anchors for bundled and downloadable dictionaries.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Script {
    Latin,
    Cyrillic,
}

#[derive(Debug, Clone, Copy)]
pub struct DictionaryEntry {
    pub id: &'static str,
    pub locale: &'static str,
    pub script: Script,
    pub bundled: bool,
    pub aff_url: &'static str,
    pub dic_url: &'static str,
    pub aff_bytes: u64,
    pub dic_bytes: u64,
    pub aff_sha256: &'static str,
    pub dic_sha256: &'static str,
}

impl DictionaryEntry {
    pub fn total_bytes(&self) -> u64 {
        self.aff_bytes + self.dic_bytes
    }
}

#[cfg(test)]
const COMMIT: &str = "8cfea406b505e4d7df52d5a19bce525df98c54ab";

macro_rules! dict_url {
    ($lang:literal, $ext:literal) => {
        concat!(
            "https://raw.githubusercontent.com/wooorm/dictionaries/",
            "8cfea406b505e4d7df52d5a19bce525df98c54ab",
            "/dictionaries/",
            $lang,
            "/index.",
            $ext
        )
    };
}

pub const CATALOG: &[DictionaryEntry] = &[
    DictionaryEntry {
        id: "en_US",
        locale: "en",
        script: Script::Latin,
        bundled: true,
        aff_url: dict_url!("en", "aff"),
        dic_url: dict_url!("en", "dic"),
        aff_bytes: 3_086,
        dic_bytes: 551_762,
        aff_sha256: "8ae1f19d4840d957728ad90555d5a8dff6cc5c046279c95ff0c00fc0a0136c7b",
        dic_sha256: "f0b1a234bd178bdd01875b2a392a9647f888b8fe879f79c52aae62c2759b3647",
    },
    DictionaryEntry {
        id: "ru_RU",
        locale: "ru",
        script: Script::Cyrillic,
        bundled: true,
        aff_url: dict_url!("ru", "aff"),
        dic_url: dict_url!("ru", "dic"),
        aff_bytes: 71_236,
        dic_bytes: 3_473_191,
        aff_sha256: "38ce7d4af78e211e9bafe4bf7e3d6a2c420591136cb738ec6648f8fdf6524cd7",
        dic_sha256: "f6047416a0204adbecf3a451b874ec8a97ee37e2cbc714466ef04d8dbcc0d6fc",
    },
    DictionaryEntry {
        id: "de_DE",
        locale: "de",
        script: Script::Latin,
        bundled: false,
        aff_url: dict_url!("de", "aff"),
        dic_url: dict_url!("de", "dic"),
        aff_bytes: 19_199,
        dic_bytes: 1_118_194,
        aff_sha256: "57fdd1b16aac2131003c91e0cf2a488becb970382a402a9ce089307301cb3ef0",
        dic_sha256: "b5c781a0cf6f285fb6b9b8ab02fbea104b987104a1efdda8a835837e89e3ec77",
    },
    DictionaryEntry {
        id: "es_ES",
        locale: "es",
        script: Script::Latin,
        bundled: false,
        aff_url: dict_url!("es", "aff"),
        dic_url: dict_url!("es", "dic"),
        aff_bytes: 167_135,
        dic_bytes: 706_202,
        aff_sha256: "892039d59db11d747061b81c3a92a52d48ba0e055b5835af1943cbd3c2fba85b",
        dic_sha256: "907f786a8ceb3456722b20ad91dd4dbe99c5c16e45015ea63155e36f26b06d2c",
    },
    DictionaryEntry {
        id: "fr_FR",
        locale: "fr",
        script: Script::Latin,
        bundled: false,
        aff_url: dict_url!("fr", "aff"),
        dic_url: dict_url!("fr", "dic"),
        aff_bytes: 199_870,
        dic_bytes: 1_229_133,
        aff_sha256: "05a735d34c912e4e381ff08ee7c747923ccf5cf9dca81d8467982fa1ca51c2b7",
        dic_sha256: "984e933237bc1224a48f42828233be9b03228260ef67aa8e2bdddcd03a26230d",
    },
];

pub fn find(id: &str) -> Option<&'static DictionaryEntry> {
    CATALOG.iter().find(|entry| entry.id == id)
}

pub fn default_ids_for_locale(locale_hint: Option<&str>) -> Vec<String> {
    let primary = locale_hint
        .map(|raw| raw.trim().to_ascii_lowercase())
        .and_then(|norm| {
            let short = norm.split(['-', '_']).next().unwrap_or("");
            CATALOG
                .iter()
                .find(|entry| entry.locale == short)
                .map(|entry| entry.id.to_string())
        });

    let mut ids = Vec::new();
    if let Some(id) = primary {
        if id != "en_US" && find(&id).is_some_and(|e| e.bundled) {
            ids.push(id);
        } else if id != "en_US" && find(&id).is_some() {
            ids.push(id);
        }
    }
    ids.push("en_US".to_string());
    ids
}

#[cfg(test)]
mod tests {
    use super::*;

    fn is_hex64(s: &str) -> bool {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    }

    #[test]
    fn catalog_is_well_formed() {
        assert!(!COMMIT.is_empty());
        for (index, entry) in CATALOG.iter().enumerate() {
            assert!(CATALOG[..index].iter().all(|other| other.id != entry.id));
            assert!(entry.aff_bytes > 0 && entry.dic_bytes > 0);
            assert!(is_hex64(entry.aff_sha256));
            assert!(is_hex64(entry.dic_sha256));
            assert!(entry.aff_url.contains(COMMIT));
            assert!(entry.dic_url.contains(COMMIT));
        }
        assert!(find("ru_RU").is_some_and(|e| e.bundled));
        assert!(find("en_US").is_some_and(|e| e.bundled));
        assert!(find("de_DE").is_some_and(|e| !e.bundled));
        assert!(find("unknown").is_none());
    }

    #[test]
    fn default_ids_deduplicates_and_includes_en_us() {
        assert_eq!(
            default_ids_for_locale(Some("ru-RU")),
            vec!["ru_RU", "en_US"]
        );
        assert_eq!(default_ids_for_locale(Some("en")), vec!["en_US"]);
        assert_eq!(default_ids_for_locale(Some("zh")), vec!["en_US"]);
        assert_eq!(default_ids_for_locale(None), vec!["en_US"]);
    }
}
