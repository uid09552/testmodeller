//! Which files may be attached as evidence of a disaster recovery plan (ADR 0080).
//!
//! The allow-list is by extension and each type's bytes must look like it (images and PDF by their first bytes,
//! text by being UTF-8 without control characters). Nothing that a browser would run is allowed (no HTML, SVG, script
//! or archive), and downloads are always served as attachments, so a file is never rendered inside the application.

/// Largest file.
pub const MAX_FILE_BYTES: usize = 5 * 1024 * 1024;
/// Longest stored name.
const MAX_NAME: usize = 100;

/// What is allowed, by extension.
const TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("pdf", "application/pdf"),
    ("txt", "text/plain"),
    ("log", "text/plain"),
    ("md", "text/plain"),
    ("csv", "text/csv"),
    ("json", "application/json"),
];

/// The extensions an upload may have, for messages.
pub fn allowed_extensions() -> String {
    TYPES.iter().map(|(e, _)| *e).collect::<Vec<_>>().join(", ")
}

/// A safe stored name: the last path segment, only letters, digits, space, `.`, `_` and `-`, at most 100 characters.
pub fn clean_name(raw: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches(['.', ' ']).to_owned();
    // Keep the extension when the name is cut.
    if cleaned.chars().count() <= MAX_NAME {
        return cleaned;
    }
    let ext = cleaned.rsplit_once('.').map_or("", |(_, e)| e);
    let keep = MAX_NAME.saturating_sub(ext.len() + 1);
    let stem: String = cleaned.chars().take(keep).collect();
    format!("{stem}.{ext}")
}

/// The content type of a file called `name` with these bytes, or why it is refused.
pub fn check(name: &str, data: &[u8]) -> Result<&'static str, String> {
    if name.is_empty() {
        return Err("the file needs a name".into());
    }
    if data.is_empty() {
        return Err("the file is empty".into());
    }
    if data.len() > MAX_FILE_BYTES {
        return Err(format!(
            "a file may be at most {} MiB",
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    let Some((_, content_type)) = TYPES.iter().find(|(e, _)| *e == ext) else {
        return Err(format!(
            "this kind of file is not accepted; use one of: {}",
            allowed_extensions()
        ));
    };
    let looks_right = match *content_type {
        "image/png" => data.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => data.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/gif" => data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a"),
        "image/webp" => data.len() > 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP",
        "application/pdf" => data.starts_with(b"%PDF-"),
        _ => is_text(data),
    };
    if looks_right {
        Ok(content_type)
    } else {
        Err(format!("the content is not a valid .{ext} file"))
    }
}

fn is_text(data: &[u8]) -> bool {
    std::str::from_utf8(data).is_ok_and(|s| {
        s.chars()
            .all(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
    })
}

/// A CSV cell that a spreadsheet cannot take for a formula.
pub fn csv_cell(s: &str) -> String {
    let safe = if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{s}")
    } else {
        s.to_owned()
    };
    format!("\"{}\"", safe.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_lose_paths_and_odd_characters() {
        assert_eq!(clean_name("../../etc/passwd.txt"), "passwd.txt");
        assert_eq!(clean_name("C:\\x\\shot 1.png"), "shot 1.png");
        assert_eq!(clean_name("a<b>\"c\".log"), "a_b__c_.log");
        assert_eq!(clean_name("..."), "");
        let long = format!("{}.png", "a".repeat(300));
        let n = clean_name(&long);
        assert!(n.chars().count() <= 100 && n.ends_with(".png"));
    }

    #[test]
    fn only_listed_types_with_matching_bytes_pass() {
        let png = b"\x89PNG\r\n\x1a\nrest";
        assert_eq!(check("a.png", png), Ok("image/png"));
        assert!(check("a.png", b"<html>").is_err());
        assert!(check("a.html", b"<html>").is_err());
        assert!(check("a.svg", b"<svg/>").is_err());
        assert!(check("a.exe", b"MZ").is_err());
        assert!(check("noext", b"x").is_err());
        assert_eq!(check("a.PDF", b"%PDF-1.7"), Ok("application/pdf"));
        assert_eq!(check("run.log", b"ok\nline\n"), Ok("text/plain"));
        assert!(check("run.log", b"bin\0ary").is_err());
        assert!(check("a.txt", b"").is_err());
        assert!(check("a.txt", &vec![b'a'; MAX_FILE_BYTES + 1]).is_err());
        assert!(check("evil.html.png", b"<script>").is_err());
    }

    #[test]
    fn csv_cells_cannot_be_formulas() {
        assert_eq!(csv_cell("=1+1"), "\"'=1+1\"");
        assert_eq!(csv_cell("a\"b"), "\"a\"\"b\"");
    }
}
