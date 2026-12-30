use crate::*;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use unicode_normalization::UnicodeNormalization;

struct Segment {
    source: String,
    text: String,
}
fn segments(parts: &Value) -> Result<Vec<Segment>> {
    let items = parts.as_array().context("Invalid segments")?;
    ensure!(items.len() <= 50000, "Too many paragraphs");
    items
        .iter()
        .map(|s| {
            let raw = s["text"].as_str().context("Missing text")?;
            let normalized = raw.nfc().collect::<String>();
            let text = normalized
                .split(|c: char| c.is_whitespace() || c == '\u{feff}')
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            Ok(Segment {
                source: s["source"].as_str().context("Missing location")?.into(),
                text,
            })
        })
        .collect()
}
fn compare(a: &Segment, b: &Segment) -> Option<Value> {
    if a.text == b.text {
        return None;
    }
    let matched = a
        .text
        .encode_utf16()
        .zip(b.text.encode_utf16())
        .take_while(|(x, y)| x == y)
        .count();
    Some(
        json!({"rule":"text-difference","reference":a.source,"current":b.source,"character":matched+1}),
    )
}
pub fn parts(data: Value) -> Result<Value> {
    let left = segments(&data["before"])?;
    let right = segments(&data["after"])?;
    ensure!(!left.is_empty(), "No original text");
    let mut findings = Vec::new();
    let mut total = 0;
    let mut add = |f: Value| {
        total += 1;
        if findings.len() < 500 {
            findings.push(f)
        }
    };
    if data["format"] == "json" {
        let mut by_key: HashMap<_, _> = right.iter().map(|r| (&r.source, r)).collect();
        for l in &left {
            if let Some(r) = by_key.remove(&l.source) {
                if let Some(f) = compare(l, r) {
                    add(f)
                }
            } else {
                add(json!({"rule":"missing-key","reference":l.source}));
            }
        }
        for r in &right {
            if by_key.remove(&r.source).is_some() {
                add(json!({"rule":"added-key","current":r.source}));
            }
        }
    } else {
        let (mut i, mut j) = (0, 0);
        while i < left.len() || j < right.len() {
            if i == left.len() {
                add(json!({"rule":"added-segment","current":right[j].source}));
                j += 1;
                continue;
            }
            if j == right.len() {
                add(json!({"rule":"missing-segment","reference":left[i].source}));
                i += 1;
                continue;
            }
            if left[i].text == right[j].text {
                i += 1;
                j += 1;
                continue;
            }
            // Align nearby paragraphs, treating equally close alternatives as edits.
            let mut skip = (0, 0);
            for n in 1..=16 {
                let l = left.get(i + n).is_some_and(|s| s.text == right[j].text);
                let r = right.get(j + n).is_some_and(|s| s.text == left[i].text);
                if l || r {
                    if l != r {
                        skip = if l { (n, 0) } else { (0, n) }
                    }
                    break;
                }
            }
            if skip == (0, 0) {
                if let Some(f) = compare(&left[i], &right[j]) {
                    add(f)
                }
                i += 1;
                j += 1
            } else {
                for _ in 0..skip.0 {
                    add(json!({"rule":"missing-segment","reference":left[i].source}));
                    i += 1;
                }
                for _ in 0..skip.1 {
                    add(json!({"rule":"added-segment","current":right[j].source}));
                    j += 1;
                }
            }
        }
    }
    Ok(
        json!({"format":data["format"],"mode":"transcription","reference":data["reference"],"current":data["current"],"before":left.len(),"after":right.len(),"total":total,"findings":findings,"state":if total==0{"no differences detected"}else{"needs review"}}),
    )
}
pub fn text(a: &str, b: &str) -> Result<Value> {
    let split = |s: &str| {
        s.lines()
            .enumerate()
            .filter(|(_, s)| !s.trim().is_empty())
            .take(50001)
            .map(|(n, t)| json!({"source":format!("line {}",n+1),"text":t}))
            .collect::<Vec<_>>()
    };
    let hash = |s: &str| format!("{:x}", Sha256::digest(s.as_bytes()));
    parts(
        json!({"format":"text","reference":hash(a),"current":hash(b),"before":split(a),"after":split(b)}),
    )
}
pub fn files(left: &str, right: &str) -> Result<Value> {
    for f in [left, right] {
        let m = fs::metadata(f)?;
        ensure!(
            m.is_file() && m.len() <= 8388608,
            "Expected UTF-8 files up to 8 MiB"
        );
    }
    text(&fs::read_to_string(left)?, &fs::read_to_string(right)?)
}
#[test]
fn local_alignment() -> Result<()> {
    let v = text("Cafe\u{301}   one\nomitted\nEnd", "Café one\nEnd")?;
    assert_eq!(v["total"], 1);
    assert_eq!(v["findings"][0]["reference"], "line 2");
    assert_eq!(text("🪶a", "🪶b")?["findings"][0]["character"], 3);
    Ok(())
}
