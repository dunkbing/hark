//! The app translates the crate's messages by their English text
//! (`src/store/said.ts`), so a message that changes must change there too.
use std::{fs, path::Path};

#[test]
fn translated_messages_are_those_of_the_sources() {
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let sources: String = fs::read_dir(here.join("src"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.is_file())
        .map(|path| fs::read_to_string(path).unwrap())
        .collect();
    let locales = fs::read_to_string(here.join("../../locales/app.yml")).unwrap();
    let known = fs::read_to_string(here.join("../../src/store/said.ts")).unwrap();
    let mut lines = locales.lines();
    let mut found = 0;
    while let Some(line) = lines.next() {
        let Some(name) = line.strip_prefix("said.").and_then(|l| l.strip_suffix(':')) else {
            continue;
        };
        assert!(known.contains(&format!("\"{name}\"")), "said.ts lacks {name}");
        let english = lines.next().unwrap().trim().strip_prefix("en: \"").unwrap();
        // The text around each `%{name}`.
        for part in english.trim_end_matches('"').split("%{") {
            let text = part.split_once('}').map_or(part, |(_, rest)| rest);
            assert!(sources.contains(text), "{name}: {text:?} is said nowhere");
        }
        found += 1;
    }
    assert!(found > 40, "{found}");
}
