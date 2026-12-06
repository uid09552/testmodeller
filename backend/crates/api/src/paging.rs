//! Paging of lists the server holds in memory (the threat model collections, ADR 0027).
//!
//! `?limit=` (1 to 500, default 100) and an opaque `?cursor=`; the answer is `{items,
//! nextCursor}`. The cursor is the offset of the next item, so it is stable while the list does
//! not change, and a client that follows it to the end sees every item once.

use axum::http::StatusCode;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;

use crate::dto::PageDto;
use crate::error::{ApiError, ApiResult};

/// Items per page unless `limit` says otherwise, and the most a page may hold.
pub const DEFAULT_LIMIT: usize = 100;
pub const MAX_LIMIT: usize = 500;

/// The paging query parameters.
#[derive(Debug, Default, Deserialize)]
pub struct PageParams {
    pub limit: Option<i64>,
    pub cursor: Option<String>,
}

fn encode(offset: usize) -> String {
    URL_SAFE_NO_PAD.encode(format!("o{offset}"))
}

/// The cursor that starts a page at `offset` (for `?offset=`, ADR 0047).
pub fn cursor_at(offset: usize) -> String {
    encode(offset)
}

fn decode(cursor: &str) -> Option<usize> {
    let bytes = URL_SAFE_NO_PAD.decode(cursor).ok()?;
    std::str::from_utf8(&bytes)
        .ok()?
        .strip_prefix('o')?
        .parse()
        .ok()
}

/// The page of `all` that `params` ask for, each item converted by `map`.
pub fn page<T, D>(all: &[T], params: &PageParams, map: impl Fn(&T) -> D) -> ApiResult<PageDto<D>> {
    let limit = match params.limit {
        None => DEFAULT_LIMIT,
        Some(n) if (1..=MAX_LIMIT as i64).contains(&n) => n as usize,
        Some(_) => {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                format!("limit must be between 1 and {MAX_LIMIT}"),
            ))
        }
    };
    let start = match &params.cursor {
        None => 0,
        Some(c) => decode(c)
            .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "the cursor is not valid"))?,
    };
    let end = start.saturating_add(limit).min(all.len());
    let items = all
        .get(start..end)
        .unwrap_or_default()
        .iter()
        .map(map)
        .collect();
    let next_cursor = (end < all.len()).then(|| encode(end));
    Ok(PageDto { items, next_cursor })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_cover_the_list_once_and_bad_input_is_refused() {
        let all: Vec<u32> = (0..250).collect();
        let mut seen = Vec::new();
        let mut cursor = None;
        loop {
            let p = page(
                &all,
                &PageParams {
                    limit: Some(100),
                    cursor: cursor.clone(),
                },
                |x| *x,
            )
            .unwrap();
            seen.extend(p.items);
            match p.next_cursor {
                Some(c) => cursor = Some(c),
                None => break,
            }
        }
        assert_eq!(seen, all);
        let first = page(&all, &PageParams::default(), |x| *x).unwrap();
        assert_eq!(first.items.len(), DEFAULT_LIMIT);
        for bad in [0, -1, 501] {
            assert!(page(
                &all,
                &PageParams {
                    limit: Some(bad),
                    cursor: None
                },
                |x| *x
            )
            .is_err());
        }
        assert!(page(
            &all,
            &PageParams {
                limit: None,
                cursor: Some("zz".into())
            },
            |x| *x
        )
        .is_err());
        // A cursor past the end is an empty last page.
        let past = encode(9999);
        let p = page(
            &all,
            &PageParams {
                limit: None,
                cursor: Some(past),
            },
            |x| *x,
        )
        .unwrap();
        assert!(p.items.is_empty() && p.next_cursor.is_none());
    }
}
