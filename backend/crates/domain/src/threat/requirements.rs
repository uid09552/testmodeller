//! Requirement catalogues and their mapping to a threat model (09-threat-modeling.md, "Requirements").
//!
//! A catalogue is a list of requirements of a standard (OWASP ASVS, PCI-DSS) or the items of a benchmark (CIS). The
//! mapping says per item whether the threat model meets it and which threats and controls show it. Nothing here
//! rates a risk; an item is a *gap* when no verified control is linked to it.

use std::collections::HashSet;

use uuid::Uuid;

use super::{Control, ControlStatus, StrideCategory};
use crate::entities::string_enum;

string_enum!(
    /// What a catalogue holds.
    CatalogKind { Requirements => "requirements", Benchmark => "benchmark" }
);
string_enum!(
    /// Where an item stands for a threat model.
    RequirementStatus {
        Compliant => "compliant",
        NonCompliant => "non-compliant",
        Open => "open",
        Recommended => "recommended",
        UnableToTest => "unable-to-test",
    }
);

/// Most items one catalogue holds.
pub const MAX_ITEMS: usize = 5000;

/// An item to store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewItem {
    /// Reference, unique in the catalogue (`V2.1.1`, `1.1.1`).
    pub reference: String,
    /// Text, summarised.
    pub text: String,
    /// Benchmark level, 1 or 2.
    pub level: Option<i32>,
    /// Component types (wire names) the item applies to; empty for all.
    pub component_types: Vec<String>,
}

/// Reads items from CSV text: a header `ref,text,level,componentTypes`, of which `level` and `componentTypes` are
/// optional columns; `componentTypes` are separated by `;`. Fields may be quoted with `"` (doubled inside).
pub fn parse_csv(text: &str) -> Result<Vec<NewItem>, String> {
    let rows = split_rows(text);
    let mut rows = rows.into_iter();
    let header: Vec<String> = rows
        .next()
        .ok_or("the CSV is empty")?
        .into_iter()
        .map(|h| h.trim().to_lowercase())
        .collect();
    let col = |name: &str| header.iter().position(|h| h == name);
    let (Some(r), Some(t)) = (col("ref"), col("text")) else {
        return Err("the header needs the columns ref and text".into());
    };
    let (level, types) = (col("level"), col("componenttypes"));
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for (n, row) in rows.enumerate() {
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        let at = |i: usize| row.get(i).map_or("", |c| c.trim());
        let reference = at(r).to_owned();
        if reference.is_empty() {
            return Err(format!("row {}: ref is empty", n + 2));
        }
        if !seen.insert(reference.clone()) {
            return Err(format!("row {}: ref {reference} appears twice", n + 2));
        }
        let level = match level.map(at).filter(|l| !l.is_empty()) {
            None => None,
            Some("1") => Some(1),
            Some("2") => Some(2),
            Some(other) => return Err(format!("row {}: level {other} is not 1 or 2", n + 2)),
        };
        out.push(NewItem {
            reference,
            text: at(t).to_owned(),
            level,
            component_types: types
                .map(at)
                .unwrap_or("")
                .split(';')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect(),
        });
        if out.len() > MAX_ITEMS {
            return Err(format!("a catalogue holds at most {MAX_ITEMS} items"));
        }
    }
    if out.is_empty() {
        return Err("the CSV has no rows".into());
    }
    Ok(out)
}

fn split_rows(text: &str) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut cell) = (Vec::new(), Vec::new(), String::new());
    let (mut quoted, mut chars) = (
        false,
        text.trim_start_matches('\u{feff}').chars().peekable(),
    );
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                cell.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => row.push(std::mem::take(&mut cell)),
            '\r' if !quoted => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            other => cell.push(other),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

/// A built-in starter catalogue.
#[derive(Debug, Clone, Copy)]
pub struct Starter {
    /// Key used on the wire.
    pub key: &'static str,
    /// Catalogue name.
    pub name: &'static str,
    /// Standard.
    pub standard: &'static str,
    /// Version of the summary.
    pub version: &'static str,
    /// `(reference, summary)`.
    pub items: &'static [(&'static str, &'static str)],
}

/// Starter sets. The texts are short summaries for planning; check the official publication.
pub const STARTERS: &[Starter] = &[
    Starter {
        key: "owasp-asvs",
        name: "OWASP ASVS (chapters, summary)",
        standard: "OWASP ASVS",
        version: "4.0 summary",
        items: &[
            ("V1", "Architecture, design and threat modelling are documented and reviewed."),
            ("V2", "Authentication: passwords, credentials and multi-factor are handled securely."),
            ("V3", "Session management: sessions are created, kept and ended securely."),
            ("V4", "Access control is enforced on a trusted service layer, deny by default."),
            ("V5", "Validation, sanitisation and encoding stop injection and similar attacks."),
            ("V6", "Stored cryptography uses approved algorithms and managed keys."),
            ("V7", "Error handling and logging give accountability without leaking data."),
            ("V8", "Data protection: sensitive data is classified and protected at rest and in use."),
            ("V9", "Communications are encrypted with strong protocols."),
            ("V10", "Malicious code and unexpected behaviour are guarded against."),
            ("V11", "Business logic cannot be abused out of order or at volume."),
            ("V12", "Files and resources are uploaded, stored and served safely."),
            ("V13", "APIs and web services are authenticated, validated and rate limited."),
            ("V14", "Configuration, dependencies and the build are hardened and verified."),
        ],
    },
    Starter {
        key: "pci-dss",
        name: "PCI DSS (principal requirements, summary)",
        standard: "PCI DSS",
        version: "4.0 summary",
        items: &[
            ("1", "Install and maintain network security controls."),
            ("2", "Apply secure configurations to all system components."),
            ("3", "Protect stored account data."),
            ("4", "Protect cardholder data with strong cryptography during transmission over open, public networks."),
            ("5", "Protect all systems and networks from malicious software."),
            ("6", "Develop and maintain secure systems and software."),
            ("7", "Restrict access to system components and cardholder data by business need to know."),
            ("8", "Identify users and authenticate access to system components."),
            ("9", "Restrict physical access to cardholder data."),
            ("10", "Log and monitor all access to system components and cardholder data."),
            ("11", "Test security of systems and networks regularly."),
            ("12", "Support information security with organisational policies and programs."),
        ],
    },
    Starter {
        key: "iso-27001",
        name: "ISO/IEC 27001 Annex A (control groups, summary)",
        standard: "ISO/IEC 27001",
        version: "2022 summary",
        items: &[
            ("A.5.1", "Policies for information security are defined, approved and communicated."),
            ("A.5.15", "Access control rules are set on business and security requirements."),
            ("A.5.23", "Use of cloud services is managed from acquisition to exit."),
            ("A.5.30", "ICT readiness supports business continuity."),
            ("A.6.3", "Personnel are made aware of and trained in information security."),
            ("A.7.1", "Physical security perimeters protect areas with information and systems."),
            ("A.8.2", "Privileged access rights are restricted and managed."),
            ("A.8.5", "Secure authentication fits the access restriction."),
            ("A.8.8", "Technical vulnerabilities are identified, evaluated and treated."),
            ("A.8.13", "Backups of information, software and systems are kept and tested."),
            ("A.8.15", "Logs of activities and events are produced, protected and reviewed."),
            ("A.8.20", "Networks and network services are secured and managed."),
            ("A.8.24", "Rules for the use of cryptography, including key management, are in place."),
            ("A.8.25", "Rules for secure development are established and applied through the life cycle."),
            ("A.8.28", "Secure coding principles are applied to software development."),
            ("A.8.29", "Security testing is carried out in development and acceptance."),
        ],
    },
    Starter {
        key: "iec-62443",
        name: "IEC 62443 foundational requirements (summary)",
        standard: "IEC 62443",
        version: "3-3 summary",
        items: &[
            ("FR 1", "Identification and authentication control: identify and authenticate all users, devices and software."),
            ("FR 2", "Use control: enforce the assigned privileges of authenticated users."),
            ("FR 3", "System integrity: protect the integrity of the system and its data against unauthorised change."),
            ("FR 4", "Data confidentiality: protect information at rest and in transit from disclosure."),
            ("FR 5", "Restricted data flow: segment the system into zones and conduits and restrict flows between them."),
            ("FR 6", "Timely response to events: report violations and take action in time."),
            ("FR 7", "Resource availability: keep the system available under attack and degraded conditions."),
        ],
    },
    Starter {
        key: "owasp-top10",
        name: "OWASP Top 10 (categories, summary)",
        standard: "OWASP Top 10",
        version: "2021 summary",
        items: &[
            ("A01", "Broken access control: enforce permissions on the server for every request."),
            ("A02", "Cryptographic failures: protect sensitive data in transit and at rest with sound cryptography."),
            ("A03", "Injection: keep untrusted data out of interpreters by validation and parameterised calls."),
            ("A04", "Insecure design: use threat modelling and secure design patterns."),
            ("A05", "Security misconfiguration: harden defaults, remove what is unused."),
            ("A06", "Vulnerable and outdated components: track and update dependencies."),
            ("A07", "Identification and authentication failures: strong credentials, session handling and multi-factor."),
            ("A08", "Software and data integrity failures: verify updates, pipelines and serialised data."),
            ("A09", "Security logging and monitoring failures: log, alert and respond to events."),
            ("A10", "Server-side request forgery: validate and restrict outgoing requests built from user input."),
        ],
    },
];

/// The STRIDE categories an item of a starter set speaks to (ADR 0078), so a gap can be read as "which kind of threat
/// would this control answer". `standard` is the catalogue's standard (`Starter::standard`), `reference` the item's
/// reference. Items of own catalogues and of items without a clear category have none.
pub fn stride_categories(standard: &str, reference: &str) -> &'static [StrideCategory] {
    use StrideCategory::{
        DenialOfService as D, ElevationOfPrivilege as E, InformationDisclosure as I,
        Repudiation as R, Spoofing as S, Tampering as T,
    };
    match (standard, reference) {
        ("OWASP ASVS", "V2" | "V3") => &[S],
        ("OWASP ASVS", "V4") => &[E],
        ("OWASP ASVS", "V5" | "V10" | "V12" | "V14") => &[T, E],
        ("OWASP ASVS", "V6" | "V8") => &[I],
        ("OWASP ASVS", "V7") => &[R],
        ("OWASP ASVS", "V9") => &[I, T],
        ("OWASP ASVS", "V11" | "V13") => &[D, T],
        ("PCI DSS", "3" | "4") => &[I],
        ("PCI DSS", "5" | "6") => &[T, E],
        ("PCI DSS", "7" | "9") => &[E],
        ("PCI DSS", "8") => &[S],
        ("PCI DSS", "10") => &[R],
        ("PCI DSS", "1" | "2") => &[I, E],
        ("ISO/IEC 27001", "A.5.15" | "A.8.2") => &[E],
        ("ISO/IEC 27001", "A.8.5") => &[S],
        ("ISO/IEC 27001", "A.8.8" | "A.8.25" | "A.8.28" | "A.8.29") => &[T, E],
        ("ISO/IEC 27001", "A.8.13" | "A.5.30") => &[D],
        ("ISO/IEC 27001", "A.8.15") => &[R],
        ("ISO/IEC 27001", "A.8.20") => &[D, I],
        ("ISO/IEC 27001", "A.8.24" | "A.5.23") => &[I, T],
        ("ISO/IEC 27001", "A.7.1") => &[T, I],
        ("IEC 62443", "FR 1") => &[S],
        ("IEC 62443", "FR 2") => &[E],
        ("IEC 62443", "FR 3") => &[T],
        ("IEC 62443", "FR 4") => &[I],
        ("IEC 62443", "FR 5") => &[I, E],
        ("IEC 62443", "FR 6") => &[R],
        ("IEC 62443", "FR 7") => &[D],
        ("OWASP Top 10", "A01") => &[E, I],
        ("OWASP Top 10", "A02") => &[I, T],
        ("OWASP Top 10", "A03" | "A08") => &[T, E],
        ("OWASP Top 10", "A05" | "A06") => &[E, T],
        ("OWASP Top 10", "A07") => &[S],
        ("OWASP Top 10", "A09") => &[R],
        ("OWASP Top 10", "A10") => &[I, E],
        _ => &[],
    }
}

/// A starter by key.
pub fn starter(key: &str) -> Option<&'static Starter> {
    STARTERS.iter().find(|s| s.key == key)
}

/// An item is covered when a *verified* control from `control_ids` exists.
pub fn covered(control_ids: &[Uuid], controls: &[Control]) -> bool {
    control_ids.iter().any(|id| {
        controls
            .iter()
            .any(|c| c.audit.id == *id && c.fields.status == ControlStatus::Verified)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_reads_quotes_levels_and_component_types() {
        let items = parse_csv(
            "ref,text,level,componentTypes\r\n1.1,\"Disable, if unused\",1,api;service\n1.2,\"He said \"\"no\"\"\",2,\n",
        )
        .unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].text, "Disable, if unused");
        assert_eq!(items[0].level, Some(1));
        assert_eq!(items[0].component_types, ["api", "service"]);
        assert_eq!(items[1].text, "He said \"no\"");
        assert!(items[1].component_types.is_empty());
    }

    #[test]
    fn csv_refuses_what_it_cannot_use() {
        assert!(parse_csv("").unwrap_err().contains("empty"));
        assert!(parse_csv("name,text\na,b")
            .unwrap_err()
            .contains("ref and text"));
        assert!(parse_csv("ref,text\n,x")
            .unwrap_err()
            .contains("ref is empty"));
        assert!(parse_csv("ref,text\na,x\na,y")
            .unwrap_err()
            .contains("twice"));
        assert!(parse_csv("ref,text,level\na,x,3")
            .unwrap_err()
            .contains("not 1 or 2"));
        assert!(parse_csv("ref,text\n").unwrap_err().contains("no rows"));
        // Optional columns may be missing.
        assert_eq!(parse_csv("ref,text\na,b\n").unwrap()[0].level, None);
    }

    #[test]
    fn starters_have_unique_references() {
        for s in STARTERS {
            let refs: HashSet<_> = s.items.iter().map(|i| i.0).collect();
            assert_eq!(refs.len(), s.items.len(), "{}", s.key);
        }
        // Every item of a starter set that has categories uses real ones, and most items have one.
        for s in STARTERS {
            let mapped = s
                .items
                .iter()
                .filter(|(r, _)| !stride_categories(s.standard, r).is_empty())
                .count();
            assert!(
                mapped * 2 >= s.items.len(),
                "{} maps {mapped} of {}",
                s.key,
                s.items.len()
            );
        }
        assert!(stride_categories("OWASP Top 10", "A09").contains(&StrideCategory::Repudiation));
        assert!(stride_categories("Own list", "1").is_empty());
        assert!(starter("owasp-asvs").is_some() && starter("nope").is_none());
        for key in ["iso-27001", "iec-62443", "owasp-top10"] {
            let s = starter(key).expect(key);
            assert!(!s.items.is_empty() && s.items.len() <= MAX_ITEMS);
            let mut refs: Vec<_> = s.items.iter().map(|i| i.0).collect();
            refs.sort_unstable();
            refs.dedup();
            assert_eq!(refs.len(), s.items.len(), "{key} has a duplicate reference");
        }
    }
}
