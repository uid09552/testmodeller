//! CI connection of a project (ADR 0079): which request finds the latest artefact of a pipeline, how it is
//! authorised, and which files of the downloaded archive are results. Pure functions; the calls are in
//! `handlers/ci.rs`.

use std::io::{Cursor, Read};

use base64::Engine;
use reqwest::Url;
use serde_json::Value;

use crate::results_import::ResultFormat;

/// Providers a connection can use.
pub const PROVIDERS: [&str; 2] = ["github-actions", "azure-pipelines"];
/// Public service of each provider, used when a connection has no own server.
pub fn default_base(provider: &str) -> &'static str {
    match provider {
        "azure-pipelines" => "https://dev.azure.com",
        _ => "https://api.github.com",
    }
}
/// Largest archive downloaded.
pub const MAX_ARCHIVE: usize = 32 * 1024 * 1024;
/// Most result files read from one archive.
pub const MAX_ENTRIES: usize = 50;
/// Largest result file (the parser's own limit is the same).
pub const MAX_ENTRY: u64 = 10 * 1024 * 1024;

/// What the latest run offers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    /// Id of the artefact (GitHub) or build (Azure): the same id is not fetched twice.
    pub id: String,
    /// Where the zip archive is.
    pub download_url: String,
}

/// Whether `repository` has the shape of the provider (`owner/repo`, or `organization/project`).
pub fn repository_ok(provider: &str, repository: &str) -> bool {
    let mut parts = repository.split('/');
    let (Some(a), Some(b), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let plain = |s: &str, spaces: bool| {
        !s.is_empty()
            && !s.chars().all(|c| c == '.')
            && s.len() <= 100
            && s.chars().all(|c| {
                c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') || (spaces && c == ' ')
            })
    };
    if provider == "azure-pipelines" {
        plain(a, false) && plain(b, true)
    } else {
        plain(a, false) && plain(b, false)
    }
}

fn url(base: &str, segments: &[&str], query: &[(&str, &str)]) -> Result<String, String> {
    let mut u = Url::parse(base).map_err(|_| "the server address is not a URL".to_owned())?;
    u.path_segments_mut()
        .map_err(|_| "the server address cannot have a path".to_owned())?
        .pop_if_empty()
        .extend(segments);
    if !query.is_empty() {
        u.query_pairs_mut().extend_pairs(query);
    }
    Ok(u.into())
}

/// The request that lists the newest artefact with this name (GitHub) or the newest finished build (Azure).
pub fn list_url(
    provider: &str,
    base: &str,
    repository: &str,
    artifact: &str,
) -> Result<String, String> {
    let (a, b) = repository.split_once('/').ok_or("bad repository")?;
    if provider == "azure-pipelines" {
        url(
            base,
            &[a, b, "_apis", "build", "builds"],
            &[
                ("statusFilter", "completed"),
                ("queryOrder", "finishTimeDescending"),
                ("$top", "1"),
                ("api-version", "7.1"),
            ],
        )
    } else {
        url(
            base,
            &["repos", a, b, "actions", "artifacts"],
            &[("name", artifact), ("per_page", "1")],
        )
    }
}

/// The newest source in the answer of [`list_url`]; `Ok(None)` when there is none yet. GitHub: the newest artefact
/// that has not expired. Azure: the newest build, whose artefact [`azure_artifact_url`] asks for.
pub fn parse_list(provider: &str, body: &[u8]) -> Result<Option<(String, Option<String>)>, String> {
    let v: Value = serde_json::from_slice(body).map_err(|_| "the answer is not JSON".to_owned())?;
    if provider == "azure-pipelines" {
        let id = v["value"][0]["id"].as_i64().map(|i| i.to_string());
        return Ok(id.map(|i| (i, None)));
    }
    let found = v["artifacts"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|a| a["expired"].as_bool() != Some(true));
    Ok(found.and_then(|a| {
        let id = a["id"].as_i64()?.to_string();
        let url = a["archive_download_url"].as_str()?.to_owned();
        Some((id, Some(url)))
    }))
}

/// Azure: the request for the artefact of a build.
pub fn azure_artifact_url(
    base: &str,
    repository: &str,
    build: &str,
    artifact: &str,
) -> Result<String, String> {
    let (a, b) = repository.split_once('/').ok_or("bad repository")?;
    url(
        base,
        &[a, b, "_apis", "build", "builds", build, "artifacts"],
        &[("artifactName", artifact), ("api-version", "7.1")],
    )
}

/// Azure: the zip address in the answer of [`azure_artifact_url`].
pub fn parse_azure_artifact(body: &[u8]) -> Result<Option<String>, String> {
    let v: Value = serde_json::from_slice(body).map_err(|_| "the answer is not JSON".to_owned())?;
    Ok(v["resource"]["downloadUrl"].as_str().map(str::to_owned))
}

/// The headers that authorise a call. The token is never logged.
pub fn auth_headers(provider: &str, token: &str) -> Vec<(&'static str, String)> {
    if provider == "azure-pipelines" {
        let basic = base64::engine::general_purpose::STANDARD.encode(format!(":{token}"));
        vec![
            ("authorization", format!("Basic {basic}")),
            ("accept", "application/json".to_owned()),
            ("user-agent", "testmodeller".to_owned()),
        ]
    } else {
        vec![
            ("authorization", format!("Bearer {token}")),
            ("accept", "application/vnd.github+json".to_owned()),
            ("x-github-api-version", "2022-11-28".to_owned()),
            ("user-agent", "testmodeller".to_owned()),
        ]
    }
}

/// The result files of a zip archive: `.xml` for JUnit, `.json` for Cucumber, at most [`MAX_ENTRIES`], each at most
/// [`MAX_ENTRY`] bytes when unpacked (so a zip bomb is refused). Names are shown, never used as a path.
pub fn extract(archive: &[u8], format: ResultFormat) -> Result<Vec<(String, Vec<u8>)>, String> {
    let ext = match format {
        ResultFormat::Junit => ".xml",
        ResultFormat::Cucumber => ".json",
    };
    let mut zip = zip::ZipArchive::new(Cursor::new(archive))
        .map_err(|_| "the artefact is not a zip archive".to_owned())?;
    let mut out = Vec::new();
    for i in 0..zip.len() {
        let file = zip
            .by_index(i)
            .map_err(|_| "the archive could not be read".to_owned())?;
        // A name that is not valid in the archive (zip 9 reports it as an error) is not a result file.
        let Ok(name) = file.name().map(|n| n.into_owned()) else {
            continue;
        };
        if file.is_dir() || !name.to_ascii_lowercase().ends_with(ext) {
            continue;
        }
        if file.size() > MAX_ENTRY {
            return Err(format!(
                "{name} is larger than {} MiB",
                MAX_ENTRY / (1024 * 1024)
            ));
        }
        if out.len() >= MAX_ENTRIES {
            return Err(format!(
                "the archive has more than {MAX_ENTRIES} result files"
            ));
        }
        // The declared size can lie: read at most one byte more than the limit.
        let mut bytes = Vec::new();
        file.take(MAX_ENTRY + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| format!("{name} could not be unpacked"))?;
        if bytes.len() as u64 > MAX_ENTRY {
            return Err(format!(
                "{name} is larger than {} MiB",
                MAX_ENTRY / (1024 * 1024)
            ));
        }
        out.push((name.chars().take(200).collect(), bytes));
    }
    Ok(out)
}

/// A sentence for a status the CI server answered with.
pub fn explain(status: u16) -> String {
    match status {
        401 | 403 => "the CI server refused the token; check it and its permissions".to_owned(),
        404 => {
            "the CI server does not know this repository or artefact; check the names".to_owned()
        }
        429 => "the CI server limits requests; try again later".to_owned(),
        s => format!("the CI server answered {s}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            w.write_all(text.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn repositories_have_the_shape_of_their_provider() {
        assert!(repository_ok("github-actions", "acme/app-1.x"));
        assert!(!repository_ok("github-actions", "acme"));
        assert!(!repository_ok("github-actions", "acme/app/extra"));
        assert!(!repository_ok("github-actions", "acme/my app"));
        assert!(!repository_ok("github-actions", "../x"));
        assert!(repository_ok("azure-pipelines", "org/My Project"));
        assert!(!repository_ok("azure-pipelines", "org name/project"));
    }

    #[test]
    fn the_list_request_encodes_what_the_user_typed() {
        let u = list_url(
            "github-actions",
            "https://api.github.com",
            "acme/app",
            "junit results&x=1",
        )
        .unwrap();
        assert_eq!(
            u,
            "https://api.github.com/repos/acme/app/actions/artifacts?name=junit+results%26x%3D1&per_page=1"
        );
        let u = list_url(
            "azure-pipelines",
            "https://dev.azure.com",
            "org/My Project",
            "r",
        )
        .unwrap();
        assert!(
            u.starts_with("https://dev.azure.com/org/My%20Project/_apis/build/builds?"),
            "{u}"
        );
        let own = list_url(
            "github-actions",
            "https://ghe.example.com/api/v3",
            "a/b",
            "r",
        )
        .unwrap();
        assert!(
            own.starts_with("https://ghe.example.com/api/v3/repos/a/b/actions/artifacts"),
            "{own}"
        );
    }

    #[test]
    fn the_newest_unexpired_artefact_or_build_is_found() {
        let gh = br#"{"artifacts":[{"id":9,"expired":true,"archive_download_url":"https://x/9"},
            {"id":7,"expired":false,"archive_download_url":"https://x/7"}]}"#;
        assert_eq!(
            parse_list("github-actions", gh).unwrap(),
            Some(("7".to_owned(), Some("https://x/7".to_owned())))
        );
        assert_eq!(
            parse_list("github-actions", br#"{"artifacts":[]}"#).unwrap(),
            None
        );
        assert_eq!(
            parse_list("azure-pipelines", br#"{"value":[{"id":42}]}"#).unwrap(),
            Some(("42".to_owned(), None))
        );
        assert!(parse_list("github-actions", b"<html>").is_err());
        assert_eq!(
            parse_azure_artifact(br#"{"resource":{"downloadUrl":"https://d/zip"}}"#).unwrap(),
            Some("https://d/zip".to_owned())
        );
    }

    #[test]
    fn credentials_are_headers_not_urls() {
        let gh = auth_headers("github-actions", "tok");
        assert!(gh
            .iter()
            .any(|(k, v)| *k == "authorization" && v == "Bearer tok"));
        let az = auth_headers("azure-pipelines", "tok");
        let basic = az.iter().find(|(k, _)| *k == "authorization").unwrap();
        assert_eq!(basic.1, "Basic OnRvaw==");
    }

    #[test]
    fn only_result_files_of_the_chosen_format_are_taken() {
        let z = zip_of(&[("reports/a.xml", "<x/>"), ("b.json", "[]"), ("c.txt", "x")]);
        let xml = extract(&z, ResultFormat::Junit).unwrap();
        assert_eq!(xml.len(), 1);
        assert_eq!(xml[0].0, "reports/a.xml");
        assert_eq!(extract(&z, ResultFormat::Cucumber).unwrap()[0].0, "b.json");
        assert!(extract(b"not a zip", ResultFormat::Junit).is_err());
    }

    #[test]
    fn an_archive_with_too_many_or_too_large_files_is_refused() {
        let many: Vec<(String, &str)> = (0..=MAX_ENTRIES)
            .map(|i| (format!("{i}.xml"), "<x/>"))
            .collect();
        let refs: Vec<(&str, &str)> = many.iter().map(|(n, t)| (n.as_str(), *t)).collect();
        assert!(extract(&zip_of(&refs), ResultFormat::Junit)
            .unwrap_err()
            .contains("more than"));
        let big = "a".repeat(MAX_ENTRY as usize + 1);
        assert!(extract(&zip_of(&[("big.xml", &big)]), ResultFormat::Junit)
            .unwrap_err()
            .contains("larger"));
    }
}
