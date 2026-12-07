//! Protocol catalogue (ADR 0065). A flow names a protocol by catalogue key, or `custom` with free text. The catalogue
//! is versioned like the rule set; a key is never reused for another protocol.

use serde::Serialize;

/// Catalogue version, bumped when an entry is added or changed.
pub const CATALOGUE_VERSION: u32 = 1;
/// Key of a protocol that is not in the catalogue.
pub const CUSTOM: &str = "custom";

/// Layer a protocol works at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Layer {
    /// Carries other protocols (TLS, SSH, IPsec).
    Transport,
    /// Application protocol.
    Application,
}

/// One catalogue entry.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Protocol {
    /// Stable key, lower case.
    pub key: &'static str,
    /// Display name.
    pub name: &'static str,
    /// Default port, if there is one.
    pub default_port: Option<u16>,
    /// Layer.
    pub layer: Layer,
    /// Encrypts by itself.
    pub encrypts: bool,
    /// Authenticates by itself.
    pub authenticates: bool,
    /// Administrative access to a host or service.
    pub admin: bool,
    /// Other spellings that map to this key (matched case-insensitively, without spaces).
    #[serde(skip)]
    pub aliases: &'static [&'static str],
}

#[allow(clippy::too_many_arguments)]
const fn p(
    key: &'static str,
    name: &'static str,
    port: Option<u16>,
    layer: Layer,
    encrypts: bool,
    authenticates: bool,
    admin: bool,
    aliases: &'static [&'static str],
) -> Protocol {
    Protocol {
        key,
        name,
        default_port: port,
        layer,
        encrypts,
        authenticates,
        admin,
        aliases,
    }
}

use Layer::{Application as A, Transport as T};

/// The catalogue.
pub const CATALOGUE: &[Protocol] = &[
    p(
        "http",
        "HTTP",
        Some(80),
        A,
        false,
        false,
        false,
        &["http/1.1"],
    ),
    p(
        "https",
        "HTTPS",
        Some(443),
        A,
        true,
        false,
        false,
        &["http+tls", "https/443", "tls", "ssl"],
    ),
    p(
        "http2",
        "HTTP/2",
        Some(443),
        A,
        true,
        false,
        false,
        &["h2", "http/2", "https/2"],
    ),
    p("grpc", "gRPC", Some(50051), A, false, false, false, &[]),
    p(
        "grpc-tls",
        "gRPC over TLS",
        Some(443),
        A,
        true,
        false,
        false,
        &["grpcs", "grpc+tls"],
    ),
    p(
        "websocket",
        "WebSocket",
        Some(80),
        A,
        false,
        false,
        false,
        &["ws"],
    ),
    p(
        "wss",
        "WebSocket over TLS",
        Some(443),
        A,
        true,
        false,
        false,
        &["websocket+tls"],
    ),
    p(
        "graphql",
        "GraphQL over HTTPS",
        Some(443),
        A,
        true,
        false,
        false,
        &["graphql-https"],
    ),
    p("amqp", "AMQP", Some(5672), A, false, true, false, &[]),
    p(
        "amqps",
        "AMQP over TLS",
        Some(5671),
        A,
        true,
        true,
        false,
        &[],
    ),
    p("mqtt", "MQTT", Some(1883), A, false, false, false, &[]),
    p(
        "mqtts",
        "MQTT over TLS",
        Some(8883),
        A,
        true,
        false,
        false,
        &["mqtt+tls"],
    ),
    p(
        "kafka",
        "Kafka (plaintext)",
        Some(9092),
        A,
        false,
        false,
        false,
        &["kafka-plaintext"],
    ),
    p(
        "kafka-tls",
        "Kafka (TLS)",
        Some(9093),
        A,
        true,
        false,
        false,
        &["kafka-ssl"],
    ),
    p(
        "kafka-sasl",
        "Kafka (SASL over TLS)",
        Some(9094),
        A,
        true,
        true,
        false,
        &["kafka-sasl-ssl"],
    ),
    p(
        "postgresql",
        "PostgreSQL",
        Some(5432),
        A,
        false,
        true,
        false,
        &["postgres", "pg"],
    ),
    p(
        "mysql",
        "MySQL",
        Some(3306),
        A,
        false,
        true,
        false,
        &["mariadb"],
    ),
    p(
        "tds",
        "TDS (SQL Server)",
        Some(1433),
        A,
        false,
        true,
        false,
        &["sql", "sqlserver", "mssql"],
    ),
    p(
        "mongodb",
        "MongoDB",
        Some(27017),
        A,
        false,
        true,
        false,
        &["mongo"],
    ),
    p("redis", "Redis", Some(6379), A, false, true, false, &[]),
    p(
        "redis-tls",
        "Redis over TLS",
        Some(6380),
        A,
        true,
        true,
        false,
        &["rediss"],
    ),
    p("ldap", "LDAP", Some(389), A, false, true, false, &[]),
    p("ldaps", "LDAPS", Some(636), A, true, true, false, &[]),
    p(
        "kerberos",
        "Kerberos",
        Some(88),
        A,
        false,
        true,
        false,
        &["krb5"],
    ),
    p("saml", "SAML", None, A, false, true, false, &[]),
    p(
        "oidc",
        "OpenID Connect",
        None,
        A,
        false,
        true,
        false,
        &["openid", "oauth2", "oauth"],
    ),
    p("ssh", "SSH", Some(22), T, true, true, true, &[]),
    p("sftp", "SFTP", Some(22), A, true, true, false, &[]),
    p("ftp", "FTP", Some(21), A, false, true, false, &[]),
    p("ftps", "FTPS", Some(990), A, true, true, false, &[]),
    p("smb", "SMB", Some(445), A, false, true, false, &["cifs"]),
    p("nfs", "NFS", Some(2049), A, false, false, false, &[]),
    p("rdp", "RDP", Some(3389), A, true, true, true, &[]),
    p(
        "snmpv2",
        "SNMPv2",
        Some(161),
        A,
        false,
        false,
        true,
        &["snmp", "snmpv2c"],
    ),
    p("snmpv3", "SNMPv3", Some(161), A, true, true, true, &[]),
    p("dns", "DNS", Some(53), A, false, false, false, &[]),
    p(
        "doh",
        "DNS over HTTPS",
        Some(443),
        A,
        true,
        false,
        false,
        &[],
    ),
    p(
        "smtp-starttls",
        "SMTP with STARTTLS",
        Some(587),
        A,
        true,
        true,
        false,
        &["smtp", "smtps"],
    ),
    p(
        "syslog-tls",
        "Syslog over TLS",
        Some(6514),
        A,
        true,
        false,
        false,
        &[],
    ),
    p("syslog", "Syslog", Some(514), A, false, false, false, &[]),
    p("telnet", "Telnet", Some(23), A, false, true, true, &[]),
    p("winrm", "WinRM", Some(5986), A, true, true, true, &[]),
    p("vnc", "VNC", Some(5900), A, false, true, true, &[]),
    p("ipsec", "IPsec", None, T, true, true, false, &[]),
    p(
        "wireguard",
        "WireGuard",
        Some(51820),
        T,
        true,
        true,
        false,
        &[],
    ),
];

/// Looks a protocol up by key.
pub fn find(key: &str) -> Option<&'static Protocol> {
    CATALOGUE.iter().find(|p| p.key == key)
}

/// The first catalogue protocol whose default port is `port`: a guess for sources that carry only a port (firewall rules).
pub fn by_default_port(port: u16) -> Option<&'static Protocol> {
    CATALOGUE.iter().find(|p| p.default_port == Some(port))
}

/// Matches free text to a catalogue key: case-insensitive, ignoring spaces, a trailing `:port`, and the key, name or any alias.
pub fn match_text(text: &str) -> Option<&'static Protocol> {
    let t: String = text
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("");
    let t = t.split(':').next().unwrap_or("").to_owned();
    if t.is_empty() {
        return None;
    }
    CATALOGUE.iter().find(|p| {
        p.key == t
            || p.name.to_lowercase().replace(' ', "") == t
            || p.aliases.iter().any(|a| *a == t)
    })
}

/// A stored protocol value as `(key, custom text)`: a catalogue key stays, `custom` keeps its text, and an older free-text
/// value is matched to the catalogue or becomes `custom` with its text.
pub fn normalize(protocol: Option<&str>, text: Option<&str>) -> (Option<String>, Option<String>) {
    let p = protocol.map(str::trim).filter(|s| !s.is_empty());
    let text = text
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    match p {
        None => (None, None),
        Some(CUSTOM) => (Some(CUSTOM.to_owned()), text),
        Some(k) if find(k).is_some() => (Some(k.to_owned()), None),
        Some(other) => match match_text(other) {
            Some(m) => (Some(m.key.to_owned()), None),
            None => (Some(CUSTOM.to_owned()), Some(other.to_owned())),
        },
    }
}

/// The catalogue entry of a stored `protocol` value (a key; `custom` and unknown values have none).
pub fn info(protocol: Option<&str>) -> Option<&'static Protocol> {
    find(protocol?)
}

/// Whether a flow's traffic is in cleartext: the answer "not encrypted", or a catalogue protocol that does not encrypt
/// itself without the answer "encrypted". An unknown or custom protocol with no answer is not judged.
pub fn is_cleartext(protocol: Option<&str>, encrypted: super::TriState) -> bool {
    match encrypted {
        super::TriState::No => true,
        super::TriState::Yes => false,
        super::TriState::Unknown => find(protocol.unwrap_or("")).is_some_and(|p| !p.encrypts),
    }
}

/// How a protocol and the encrypted flag of a flow disagree.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Contradiction {
    /// A cleartext protocol on a flow marked encrypted.
    CleartextMarkedEncrypted,
    /// An encrypting protocol on a flow marked not encrypted.
    EncryptedMarkedCleartext,
}

/// Checks a flow's catalogue protocol against its encrypted answer. `custom` and unknown answers never contradict.
pub fn contradiction(protocol: Option<&str>, encrypted: super::TriState) -> Option<Contradiction> {
    let p = find(protocol?)?;
    match (p.encrypts, encrypted) {
        (false, super::TriState::Yes) => Some(Contradiction::CleartextMarkedEncrypted),
        (true, super::TriState::No) => Some(Contradiction::EncryptedMarkedCleartext),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::threat::TriState;

    #[test]
    fn keys_are_unique_and_lower_case() {
        let mut keys: Vec<_> = CATALOGUE.iter().map(|p| p.key).collect();
        assert!(keys.iter().all(|k| *k == k.to_lowercase()));
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), CATALOGUE.len());
        assert!(CATALOGUE.len() >= 40);
    }

    #[test]
    fn matches_spellings() {
        for (t, k) in [
            ("HTTPS", "https"),
            ("HTTPS/443", "https"),
            ("https:443", "https"),
            ("TLS", "https"),
            ("gRPC over TLS", "grpc-tls"),
            ("Postgres", "postgresql"),
            ("SQL", "tds"),
            ("rediss", "redis-tls"),
            (" ssh ", "ssh"),
        ] {
            assert_eq!(match_text(t).map(|p| p.key), Some(k), "{t}");
        }
        assert!(match_text("our-own-bus").is_none());
        assert!(match_text("").is_none());
    }

    #[test]
    fn normalizes_old_values() {
        assert_eq!(
            normalize(Some("HTTP/2"), None),
            (Some("http2".into()), None)
        );
        assert_eq!(
            normalize(Some("https"), Some("ignored")),
            (Some("https".into()), None)
        );
        assert_eq!(
            normalize(Some("MyBus"), None),
            (Some("custom".into()), Some("MyBus".into()))
        );
        assert_eq!(
            normalize(Some("custom"), Some(" X ")),
            (Some("custom".into()), Some("X".into()))
        );
        assert_eq!(normalize(Some("  "), None), (None, None));
    }

    #[test]
    fn finds_contradictions() {
        assert_eq!(
            contradiction(Some("http"), TriState::Yes),
            Some(Contradiction::CleartextMarkedEncrypted)
        );
        assert_eq!(
            contradiction(Some("https"), TriState::No),
            Some(Contradiction::EncryptedMarkedCleartext)
        );
        assert_eq!(contradiction(Some("https"), TriState::Unknown), None);
        assert_eq!(contradiction(Some("custom"), TriState::No), None);
        assert_eq!(contradiction(None, TriState::No), None);
    }
}
