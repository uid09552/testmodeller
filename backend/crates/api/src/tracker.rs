//! Issue tracker clients for Jira and Azure DevOps (ADR 0048).
//!
//! Everything provider-specific is here as pure functions from a [`Config`] to a [`Call`] and from
//! an answer to a ticket state, so the requests can be tested without a network. [`send`] runs a
//! call through the SSRF guard of `egress`. The credentials are opened by the caller, passed in
//! for one call and never logged or returned.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::Method;
use serde_json::{json, Value};

use crate::egress::{self, EgressPolicy};

/// The trackers that are supported.
pub const PROVIDERS: [&str; 3] = ["jira-cloud", "jira-server", "azure-devops"];

/// Status names that count as done for Azure DevOps when the connection names none.
pub const DEFAULT_DONE_STATES: [&str; 4] = ["Done", "Closed", "Resolved", "Removed"];

/// A connection as the clients need it.
#[derive(Debug, Clone)]
pub struct Config {
    pub provider: String,
    pub base_url: String,
    pub project_key: String,
    pub issue_type: String,
    pub username: Option<String>,
    pub done_states: Vec<String>,
}

/// One request to a tracker.
#[derive(Debug, Clone)]
pub struct Call {
    pub method: Method,
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub body: Option<(String, Vec<u8>)>,
}

/// A ticket as the tracker reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Remote {
    pub external_id: String,
    pub url: String,
    pub status: String,
    pub done: bool,
}

impl Config {
    fn base(&self) -> &str {
        self.base_url.trim_end_matches('/')
    }

    fn is_azure(&self) -> bool {
        self.provider == "azure-devops"
    }

    /// Jira REST version: 3 on Cloud (rich-text descriptions), 2 on Data Center.
    fn jira_api(&self) -> &'static str {
        if self.provider == "jira-cloud" {
            "3"
        } else {
            "2"
        }
    }
}

/// Percent-encodes a path segment.
fn segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The `Authorization` header: Jira Cloud basic (account e-mail and API token), Jira Data Center
/// bearer (personal access token), Azure DevOps basic with an empty user name and the personal
/// access token as the password.
pub fn authorization(cfg: &Config, secret: &str) -> String {
    match cfg.provider.as_str() {
        "jira-server" => format!("Bearer {secret}"),
        "azure-devops" => format!("Basic {}", BASE64.encode(format!(":{secret}"))),
        _ => format!(
            "Basic {}",
            BASE64.encode(format!(
                "{}:{secret}",
                cfg.username.as_deref().unwrap_or_default()
            ))
        ),
    }
}

fn call(cfg: &Config, secret: &str, method: Method, url: String) -> Call {
    Call {
        method,
        url,
        headers: vec![("authorization", authorization(cfg, secret))],
        body: None,
    }
}

/// Reads the project: proves the address, the credentials and the project key.
pub fn test_call(cfg: &Config, secret: &str) -> Call {
    let url = if cfg.is_azure() {
        format!(
            "{}/_apis/projects/{}?api-version=7.1",
            cfg.base(),
            segment(&cfg.project_key)
        )
    } else {
        format!(
            "{}/rest/api/{}/project/{}",
            cfg.base(),
            cfg.jira_api(),
            segment(&cfg.project_key)
        )
    };
    call(cfg, secret, Method::GET, url)
}

fn paragraphs(text: &str) -> Vec<&str> {
    text.split("\n\n")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect()
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Creates a ticket with `title` and `description` (plain text, paragraphs separated by an empty
/// line).
pub fn create_call(cfg: &Config, secret: &str, title: &str, description: &str) -> Call {
    if cfg.is_azure() {
        let html: String = paragraphs(description)
            .iter()
            .map(|p| format!("<p>{}</p>", escape_html(p).replace('\n', "<br>")))
            .collect();
        let patch = json!([
            {"op": "add", "path": "/fields/System.Title", "value": title},
            {"op": "add", "path": "/fields/System.Description", "value": html},
            {"op": "add", "path": "/fields/System.Tags", "value": "TestModeller"},
        ]);
        let url = format!(
            "{}/{}/_apis/wit/workitems/${}?api-version=7.1",
            cfg.base(),
            segment(&cfg.project_key),
            segment(&cfg.issue_type)
        );
        let mut c = call(cfg, secret, Method::POST, url);
        c.body = Some((
            "application/json-patch+json".into(),
            patch.to_string().into_bytes(),
        ));
        return c;
    }
    let description = if cfg.provider == "jira-cloud" {
        // Jira Cloud's v3 takes the Atlassian document format.
        json!({
            "type": "doc", "version": 1,
            "content": paragraphs(description).iter().map(|p| json!({
                "type": "paragraph",
                "content": [{"type": "text", "text": p}],
            })).collect::<Vec<_>>(),
        })
    } else {
        Value::String(description.to_owned())
    };
    let body = json!({"fields": {
        "project": {"key": cfg.project_key},
        "summary": title,
        "issuetype": {"name": cfg.issue_type},
        "description": description,
        "labels": ["TestModeller"],
    }});
    let mut c = call(
        cfg,
        secret,
        Method::POST,
        format!("{}/rest/api/{}/issue", cfg.base(), cfg.jira_api()),
    );
    c.body = Some(("application/json".into(), body.to_string().into_bytes()));
    c
}

/// Reads the status of a ticket.
pub fn status_call(cfg: &Config, secret: &str, external_id: &str) -> Call {
    let url = if cfg.is_azure() {
        format!(
            "{}/_apis/wit/workitems/{}?fields=System.State&api-version=7.1",
            cfg.base(),
            segment(external_id)
        )
    } else {
        format!(
            "{}/rest/api/{}/issue/{}?fields=status",
            cfg.base(),
            cfg.jira_api(),
            segment(external_id)
        )
    };
    call(cfg, secret, Method::GET, url)
}

fn is_done(cfg: &Config, status: &str, category_done: Option<bool>) -> bool {
    if let Some(done) = category_done {
        if cfg.done_states.is_empty() {
            return done;
        }
    }
    let names: Vec<&str> = if cfg.done_states.is_empty() {
        DEFAULT_DONE_STATES.to_vec()
    } else {
        cfg.done_states.iter().map(String::as_str).collect()
    };
    names.iter().any(|n| n.eq_ignore_ascii_case(status))
}

/// Reads a ticket from the answer to a create or a status call. Jira answers a create with only
/// the key, so its status comes from the status call that follows.
pub fn parse_remote(cfg: &Config, body: &[u8]) -> Result<Remote, String> {
    let v: Value = serde_json::from_slice(body)
        .map_err(|_| "the tracker answered with something that is not JSON".to_owned())?;
    if cfg.is_azure() {
        let id = v
            .get("id")
            .and_then(Value::as_i64)
            .ok_or("the tracker's answer has no work item id")?
            .to_string();
        let status = v["fields"]["System.State"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let url = v["_links"]["html"]["href"].as_str().map_or_else(
            || {
                format!(
                    "{}/{}/_workitems/edit/{id}",
                    cfg.base(),
                    segment(&cfg.project_key)
                )
            },
            str::to_owned,
        );
        return Ok(Remote {
            done: is_done(cfg, &status, None),
            external_id: id,
            url,
            status,
        });
    }
    let key = v
        .get("key")
        .and_then(Value::as_str)
        .ok_or("the tracker's answer has no issue key")?
        .to_owned();
    let status = v["fields"]["status"]["name"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let category = v["fields"]["status"]["statusCategory"]["key"]
        .as_str()
        .map(|k| k == "done");
    Ok(Remote {
        done: is_done(cfg, &status, category),
        url: format!("{}/browse/{key}", cfg.base()),
        external_id: key,
        status,
    })
}

/// The ticket a tracker's webhook payload is about: a Jira issue key or an Azure DevOps work
/// item id. The payload is never trusted for the status; the ticket is read again.
pub fn hook_external_id(payload: &Value) -> Option<String> {
    if let Some(k) = payload["issue"]["key"].as_str() {
        return Some(k.to_owned());
    }
    let r = &payload["resource"];
    r.get("workItemId")
        .or_else(|| r.get("id"))
        .and_then(Value::as_i64)
        .map(|i| i.to_string())
}

/// A user-facing message for a tracker's HTTP status.
pub fn explain(status: u16) -> String {
    match status {
        401 => "the tracker did not accept the credentials; check the token and, for Jira Cloud, the e-mail".into(),
        403 => "the tracker refused access; the token needs permission to read and create work items in the project".into(),
        404 => "the tracker has no such project or ticket; check the address and the project key".into(),
        400 | 422 => "the tracker rejected the request; check the issue or work item type and the required fields of the project".into(),
        429 => "the tracker asks to slow down; try again in a minute".into(),
        s if s >= 500 => format!("the tracker failed (HTTP {s}); try again later"),
        s => format!("the tracker answered HTTP {s}"),
    }
}

/// Runs a call through the guard; a non-2xx answer is an error with [`explain`]'s message.
pub async fn send(call: Call, policy: EgressPolicy) -> Result<Vec<u8>, String> {
    let answer = egress::request(call.method, &call.url, &call.headers, call.body, policy).await?;
    if (200..300).contains(&answer.status) {
        Ok(answer.body)
    } else {
        Err(explain(answer.status))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(provider: &str) -> Config {
        Config {
            provider: provider.into(),
            base_url: "https://t.example.com/".into(),
            project_key: "SEC".into(),
            issue_type: "Task".into(),
            username: Some("me@example.com".into()),
            done_states: vec![],
        }
    }

    fn body(c: &Call) -> Value {
        serde_json::from_slice(&c.body.as_ref().unwrap().1).unwrap()
    }

    #[test]
    fn azure_devops_uses_the_pat_as_basic_password_with_an_empty_user() {
        let h = authorization(&cfg("azure-devops"), "pat123");
        assert_eq!(h, format!("Basic {}", BASE64.encode(":pat123")));
    }

    #[test]
    fn jira_cloud_is_basic_with_email_and_data_center_is_bearer() {
        assert_eq!(
            authorization(&cfg("jira-cloud"), "tok"),
            format!("Basic {}", BASE64.encode("me@example.com:tok"))
        );
        assert_eq!(authorization(&cfg("jira-server"), "pat"), "Bearer pat");
    }

    #[test]
    fn jira_cloud_creates_with_v3_and_a_rich_text_description() {
        let c = create_call(&cfg("jira-cloud"), "s", "THR-1: x", "one\n\ntwo");
        assert_eq!(c.url, "https://t.example.com/rest/api/3/issue");
        let b = body(&c);
        assert_eq!(b["fields"]["project"]["key"], "SEC");
        assert_eq!(
            b["fields"]["description"]["content"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }

    #[test]
    fn jira_data_center_creates_with_v2_and_a_plain_description() {
        let c = create_call(&cfg("jira-server"), "s", "t", "plain");
        assert_eq!(c.url, "https://t.example.com/rest/api/2/issue");
        assert_eq!(body(&c)["fields"]["description"], "plain");
    }

    #[test]
    fn azure_devops_creates_a_json_patch_for_the_work_item_type() {
        let mut k = cfg("azure-devops");
        k.project_key = "My Project".into();
        let c = create_call(&k, "pat", "T <1>", "a & b");
        assert_eq!(
            c.url,
            "https://t.example.com/My%20Project/_apis/wit/workitems/$Task?api-version=7.1"
        );
        assert_eq!(c.body.as_ref().unwrap().0, "application/json-patch+json");
        let b = body(&c);
        assert_eq!(b[0]["value"], "T <1>");
        assert_eq!(b[1]["value"], "<p>a &amp; b</p>");
    }

    #[test]
    fn a_jira_status_uses_the_status_category() {
        let c = cfg("jira-cloud");
        let done = br#"{"key":"SEC-1","fields":{"status":{"name":"Fertig","statusCategory":{"key":"done"}}}}"#;
        let r = parse_remote(&c, done).unwrap();
        assert_eq!((r.external_id.as_str(), r.done), ("SEC-1", true));
        assert_eq!(r.url, "https://t.example.com/browse/SEC-1");
        let open = br#"{"key":"SEC-1","fields":{"status":{"name":"In Progress","statusCategory":{"key":"indeterminate"}}}}"#;
        assert!(!parse_remote(&c, open).unwrap().done);
    }

    #[test]
    fn azure_devops_done_is_by_state_name_and_configurable() {
        let mut k = cfg("azure-devops");
        let a = br#"{"id":42,"fields":{"System.State":"Closed"},"_links":{"html":{"href":"https://x/42"}}}"#;
        let r = parse_remote(&k, a).unwrap();
        assert_eq!(
            (r.external_id.as_str(), r.done, r.url.as_str()),
            ("42", true, "https://x/42")
        );
        k.done_states = vec!["Shipped".into()];
        assert!(!parse_remote(&k, a).unwrap().done);
    }

    #[test]
    fn a_hook_payload_names_the_ticket() {
        assert_eq!(
            hook_external_id(&json!({"issue": {"key": "SEC-9"}})).as_deref(),
            Some("SEC-9")
        );
        assert_eq!(
            hook_external_id(&json!({"resource": {"workItemId": 7}})).as_deref(),
            Some("7")
        );
        assert_eq!(hook_external_id(&json!({"x": 1})), None);
    }
}
