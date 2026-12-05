//! Tags (labels) on elements (ADR 0046). One rule for every element kind and every entry point
//! (HTTP API, MCP tools, AI proposals), so a tag means the same thing everywhere.

/// Most tags on one element.
pub const MAX_TAGS: usize = 20;
/// Longest tag, in characters, after trimming.
pub const MAX_TAG_LEN: usize = 40;

/// Why a list of tags was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TagError {
    /// More than [`MAX_TAGS`] tags remain after cleaning.
    TooMany,
    /// A tag is longer than [`MAX_TAG_LEN`] characters.
    TooLong(String),
}

impl std::fmt::Display for TagError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooMany => write!(f, "at most {MAX_TAGS} tags are allowed"),
            Self::TooLong(t) => write!(
                f,
                "tag '{t}' is longer than {MAX_TAG_LEN} characters; shorten it"
            ),
        }
    }
}

impl std::error::Error for TagError {}

/// Trims every tag, drops empty ones and duplicates (compared ignoring case; the first
/// spelling wins), keeps the order and checks the limits.
pub fn normalize_tags<I, S>(tags: I) -> Result<Vec<String>, TagError>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t = t.as_ref().trim();
        if t.is_empty() {
            continue;
        }
        if t.chars().count() > MAX_TAG_LEN {
            return Err(TagError::TooLong(t.to_owned()));
        }
        if out.iter().any(|o| o.to_lowercase() == t.to_lowercase()) {
            continue;
        }
        out.push(t.to_owned());
    }
    if out.len() > MAX_TAGS {
        return Err(TagError::TooMany);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_drops_empty_and_duplicates_keeping_order_and_first_spelling() {
        let got = normalize_tags(["  Payments ", "", "payments", "release-2", "   "]).unwrap();
        assert_eq!(got, vec!["Payments", "release-2"]);
    }

    #[test]
    fn empty_input_is_empty() {
        assert!(normalize_tags(Vec::<String>::new()).unwrap().is_empty());
    }

    #[test]
    fn refuses_a_tag_over_the_length_limit() {
        let long = "x".repeat(MAX_TAG_LEN + 1);
        assert_eq!(normalize_tags([long.clone()]), Err(TagError::TooLong(long)));
        assert!(normalize_tags(["x".repeat(MAX_TAG_LEN)]).is_ok());
    }

    #[test]
    fn counts_characters_not_bytes() {
        assert!(normalize_tags(["ä".repeat(MAX_TAG_LEN)]).is_ok());
    }

    #[test]
    fn refuses_more_than_the_limit_after_cleaning() {
        let many: Vec<String> = (0..=MAX_TAGS).map(|i| format!("t{i}")).collect();
        assert_eq!(normalize_tags(many), Err(TagError::TooMany));
        // Duplicates do not count towards the limit.
        let dup: Vec<String> = (0..=MAX_TAGS).map(|_| "same".to_owned()).collect();
        assert_eq!(normalize_tags(dup).unwrap(), vec!["same"]);
    }
}
