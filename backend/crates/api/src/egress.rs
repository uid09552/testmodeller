//! Outbound requests to addresses a user chose (webhooks, ADR 0028), guarded against SSRF.
//!
//! A URL a user types must not reach the server's own network. The guard allows only `https`,
//! resolves the host itself, refuses every non-public address (loopback, private, link-local
//! such as cloud metadata, carrier-grade NAT, multicast, unspecified, and IPv4-mapped or
//! translated forms of these), connects to the address it vetted (so a second DNS answer
//! cannot swap the target), follows no redirects, and bounds time and response size.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use reqwest::Url;

/// How long one request may take.
pub const TIMEOUT: Duration = Duration::from_secs(5);

/// What outbound requests may reach.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct EgressPolicy {
    /// Allow `http` and private addresses. Off in production; development and tests turn it on
    /// to reach a receiver on the same machine.
    pub allow_private: bool,
}

/// Why a URL was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EgressError {
    /// Not a URL, or not `https`.
    Scheme(String),
    /// No host, or userinfo in the URL.
    Host(String),
    /// The host resolves to an address outside the public internet.
    Private(IpAddr),
    /// The host does not resolve.
    Resolve(String),
}

impl std::fmt::Display for EgressError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Scheme(m) | Self::Host(m) | Self::Resolve(m) => f.write_str(m),
            Self::Private(ip) => write!(
                f,
                "the address {ip} is not on the public internet; webhooks may only call public hosts"
            ),
        }
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || o[0] == 0
        || (o[0] == 100 && (o[1] & 0xc0) == 64) // 100.64.0.0/10 carrier-grade NAT
        || (o[0] == 192 && o[1] == 0 && o[2] == 0) // 192.0.0.0/24
        || (o[0] == 198 && (o[1] & 0xfe) == 18) // 198.18.0.0/15 benchmarking
        || o[0] >= 240) // reserved
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    let s = ip.segments();
    // 64:ff9b::/96 (NAT64) carries an IPv4 address in its last 32 bits.
    if s[0] == 0x64 && s[1] == 0xff9b && s[2..6].iter().all(|x| *x == 0) {
        let v4 = Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8);
        return is_public_v4(v4);
    }
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (s[0] & 0xfe00) == 0xfc00 // fc00::/7 unique local
        || (s[0] & 0xffc0) == 0xfe80 // fe80::/10 link-local
        || (s[0] == 0x2001 && s[1] == 0x0db8)) // documentation
}

/// Whether an address is on the public internet.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => is_public_v4(v),
        IpAddr::V6(v) => is_public_v6(v),
    }
}

/// Parses `raw` and checks what can be checked without the network: the scheme and the host.
pub fn parse(raw: &str, policy: EgressPolicy) -> Result<Url, EgressError> {
    let url = Url::parse(raw.trim()).map_err(|_| EgressError::Scheme("not a valid URL".into()))?;
    match (url.scheme(), policy.allow_private) {
        ("https", _) | ("http", true) => {}
        _ => {
            return Err(EgressError::Scheme(
                "the URL must start with https://".into(),
            ))
        }
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(EgressError::Host(
            "the URL must not contain credentials".into(),
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| EgressError::Host("the URL has no host".into()))?;
    if !policy.allow_private
        && (host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost"))
    {
        return Err(EgressError::Private(IpAddr::V4(Ipv4Addr::LOCALHOST)));
    }
    Ok(url)
}

/// Resolves the host and returns the address to connect to. Every address the name resolves to
/// must be public (unless the policy allows private ones), not just the first.
pub async fn resolve(url: &Url, policy: EgressPolicy) -> Result<SocketAddr, EgressError> {
    let host = url
        .host_str()
        .ok_or_else(|| EgressError::Host("the URL has no host".into()))?;
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
        .await
        .map_err(|_| EgressError::Resolve(format!("the host {host} does not resolve")))?
        .collect();
    let first = *addrs
        .first()
        .ok_or_else(|| EgressError::Resolve(format!("the host {host} does not resolve")))?;
    if !policy.allow_private {
        if let Some(bad) = addrs.iter().find(|a| !is_public(a.ip())) {
            return Err(EgressError::Private(bad.ip()));
        }
    }
    Ok(first)
}

/// Checks a URL completely: syntax, scheme, host and where it resolves.
pub async fn check(raw: &str, policy: EgressPolicy) -> Result<Url, EgressError> {
    let url = parse(raw, policy)?;
    resolve(&url, policy).await?;
    Ok(url)
}

/// The outcome of one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sent {
    /// HTTP status of the answer.
    pub status: u16,
}

/// POSTs `body` to `raw` with `headers`, through the guard. Connects to the vetted address,
/// follows no redirect and reads no response body.
pub async fn post(
    raw: &str,
    headers: &[(&str, String)],
    body: Vec<u8>,
    policy: EgressPolicy,
) -> Result<Sent, String> {
    let url = parse(raw, policy).map_err(|e| e.to_string())?;
    let addr = resolve(&url, policy).await.map_err(|e| e.to_string())?;
    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_matches(['[', ']'])
        .to_owned();
    let client = reqwest::Client::builder()
        .resolve(&host, addr)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(TIMEOUT)
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = client
        .post(url)
        .header("content-type", "application/json")
        .body(body);
    for (k, v) in headers {
        request = request.header(*k, v);
    }
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "the receiver did not answer in time".to_owned()
        } else {
            "the receiver could not be reached".to_owned()
        }
    })?;
    Ok(Sent {
        status: response.status().as_u16(),
    })
}

/// A response read through the guard.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    /// HTTP status.
    pub status: u16,
    /// Body, cut at [`MAX_BODY`] bytes.
    pub body: Vec<u8>,
}

/// Largest response body [`request`] keeps.
pub const MAX_BODY: usize = 256 * 1024;

/// Sends a request to a tracker the user configured, through the guard: public `https` hosts
/// only, the vetted address, no redirect, bounded time and body. Unlike [`post`] it returns the
/// answer, because the caller needs the created ticket.
pub async fn request(
    method: reqwest::Method,
    raw: &str,
    headers: &[(&str, String)],
    body: Option<(String, Vec<u8>)>,
    policy: EgressPolicy,
) -> Result<Answer, String> {
    let url = parse(raw, policy).map_err(|e| e.to_string())?;
    let addr = resolve(&url, policy).await.map_err(|e| e.to_string())?;
    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_matches(['[', ']'])
        .to_owned();
    let client = reqwest::Client::builder()
        .resolve(&host, addr)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client
        .request(method, url)
        .header("accept", "application/json");
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    if let Some((content_type, bytes)) = body {
        req = req.header("content-type", content_type).body(bytes);
    }
    let mut response = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "the tracker did not answer in time".to_owned()
        } else {
            "the tracker could not be reached".to_owned()
        }
    })?;
    let status = response.status().as_u16();
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "the tracker's answer was cut off".to_owned())?
    {
        body.extend_from_slice(&chunk);
        if body.len() >= MAX_BODY {
            body.truncate(MAX_BODY);
            break;
        }
    }
    Ok(Answer { status, body })
}

/// Most redirects [`fetch`] follows.
const MAX_REDIRECTS: usize = 3;

/// A file read through the guard.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fetched {
    /// HTTP status of the last answer.
    pub status: u16,
    /// Body; never longer than the limit given.
    pub body: Vec<u8>,
}

/// GETs `raw` through the guard and follows redirects itself (CI artefacts are served from a signed storage
/// URL): every hop must pass [`parse`] and [`resolve`] again, so a redirect cannot reach the server's own network.
/// `headers` (the credentials) go only to the host of the first URL; a hop to another host gets none. A body longer
/// than `max_body` is an error, not a cut file. `timeout` limits each request (`TM_CI_TIMEOUT_SECS`).
pub async fn fetch(
    raw: &str,
    headers: &[(&str, String)],
    max_body: usize,
    policy: EgressPolicy,
    timeout: Duration,
) -> Result<Fetched, String> {
    let mut url = parse(raw, policy).map_err(|e| e.to_string())?;
    let first_host = url.host_str().unwrap_or_default().to_owned();
    for _ in 0..=MAX_REDIRECTS {
        let addr = resolve(&url, policy).await.map_err(|e| e.to_string())?;
        let host = url
            .host_str()
            .unwrap_or_default()
            .trim_matches(['[', ']'])
            .to_owned();
        let client = reqwest::Client::builder()
            .resolve(&host, addr)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(timeout)
            .no_proxy()
            .build()
            .map_err(|e| e.to_string())?;
        let mut req = client.get(url.clone());
        if url.host_str().unwrap_or_default() == first_host {
            for (k, v) in headers {
                req = req.header(*k, v);
            }
        }
        let mut response = req.send().await.map_err(|e| {
            if e.is_timeout() {
                "the server did not answer in time".to_owned()
            } else {
                "the server could not be reached".to_owned()
            }
        })?;
        let status = response.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "the server redirected without a location".to_owned())?;
            let next = url
                .join(location)
                .map_err(|_| "the server sent a bad redirect".to_owned())?;
            url = parse(next.as_str(), policy).map_err(|e| e.to_string())?;
            continue;
        }
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "the answer was cut off".to_owned())?
        {
            if body.len() + chunk.len() > max_body {
                return Err(format!(
                    "the file is larger than the {} MiB limit",
                    max_body / (1024 * 1024)
                ));
            }
            body.extend_from_slice(&chunk);
        }
        return Ok(Fetched { status, body });
    }
    Err("the server redirected too often".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const STRICT: EgressPolicy = EgressPolicy {
        allow_private: false,
    };

    #[test]
    fn only_public_addresses_pass() {
        for ok in [
            "8.8.8.8",
            "1.1.1.1",
            "93.184.216.34",
            "2606:4700:4700::1111",
        ] {
            assert!(is_public(ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "127.0.0.1",
            "10.0.0.5",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "100.127.255.255",
            "0.0.0.0",
            "0.1.2.3",
            "224.0.0.1",
            "255.255.255.255",
            "192.0.2.1",
            "198.18.0.1",
            "240.0.0.1",
            "::1",
            "::",
            "fc00::1",
            "fd12::1",
            "fe80::1",
            "ff02::1",
            "2001:db8::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "::ffff:169.254.169.254",
            "64:ff9b::7f00:1",
            "64:ff9b::a9fe:a9fe",
        ] {
            assert!(!is_public(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn urls_need_https_a_host_and_no_credentials() {
        assert!(parse("https://hooks.example.com/x", STRICT).is_ok());
        for bad in [
            "http://hooks.example.com/x",
            "ftp://hooks.example.com/",
            "file:///etc/passwd",
            "https://user:pw@hooks.example.com/",
            "https://localhost/x",
            "https://api.localhost/x",
            "not a url",
            "https://",
        ] {
            assert!(parse(bad, STRICT).is_err(), "{bad}");
        }
        // The permissive policy (development, tests) allows http.
        assert!(parse(
            "http://127.0.0.1:9/x",
            EgressPolicy {
                allow_private: true
            }
        )
        .is_ok());
    }

    #[tokio::test]
    async fn literal_private_hosts_are_refused_after_parsing_and_resolution() {
        for bad in [
            "https://127.0.0.1/x",
            "https://[::1]/x",
            "https://169.254.169.254/latest/meta-data",
            "https://10.1.2.3:8443/x",
            "https://[::ffff:192.168.0.1]/x",
            // Decimal and hex spellings of loopback normalise to 127.0.0.1 in a URL.
            "https://2130706433/x",
            "https://0x7f000001/x",
            "https://0177.0.0.1/x",
        ] {
            match check(bad, STRICT).await {
                Err(EgressError::Private(_)) => {}
                other => panic!("{bad}: {other:?}"),
            }
        }
    }

    #[tokio::test]
    async fn a_request_to_a_private_address_is_never_sent() {
        let err = post("https://127.0.0.1:9/x", &[], b"{}".to_vec(), STRICT)
            .await
            .unwrap_err();
        assert!(err.contains("not on the public internet"), "{err}");
    }
}
