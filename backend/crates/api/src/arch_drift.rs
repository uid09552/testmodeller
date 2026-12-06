//! Drift: the difference between the architecture in a threat model and a source read by `arch_import` (ADR 0057).
//! Pure. Elements are matched by name (flows by their two ends); nothing is changed by a comparison.

use serde::{Deserialize, Serialize};
use tm_domain::threat::arch::Architecture;

use crate::arch_import::Proposal;

/// One difference.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// `added` (in the source, not modelled), `removed` (modelled, not in the source) or `changed`.
    pub change: String,
    /// `zone`, `component` or `flow`.
    pub kind: String,
    pub name: String,
    /// What differs, for `changed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

fn key(s: &str) -> String {
    s.trim().to_lowercase()
}

fn finding(change: &str, kind: &str, name: &str, detail: Option<String>) -> Finding {
    Finding {
        change: change.into(),
        kind: kind.into(),
        name: name.into(),
        detail,
    }
}

/// Compares the model with the source.
pub fn diff(arch: &Architecture, src: &Proposal) -> Vec<Finding> {
    let mut out = Vec::new();
    let zone_name = |id| arch.zone(id).map(|z| z.fields.name.clone());
    for z in &src.zones {
        match arch
            .zones
            .iter()
            .find(|m| key(&m.fields.name) == key(&z.name))
        {
            None => out.push(finding("added", "zone", &z.name, None)),
            Some(m) if m.fields.kind != z.kind && z.kind != tm_domain::threat::ZoneKind::Other => {
                out.push(finding(
                    "changed",
                    "zone",
                    &z.name,
                    Some(format!(
                        "kind {} in the model, {} in the source",
                        m.fields.kind.as_str(),
                        z.kind.as_str()
                    )),
                ))
            }
            Some(_) => {}
        }
    }
    for m in &arch.zones {
        if !src
            .zones
            .iter()
            .any(|z| key(&z.name) == key(&m.fields.name))
        {
            out.push(finding("removed", "zone", &m.fields.name, None));
        }
    }
    for c in &src.components {
        match arch
            .components
            .iter()
            .find(|m| key(&m.fields.name) == key(&c.name))
        {
            None => out.push(finding("added", "component", &c.name, None)),
            Some(m) => {
                let mut d = Vec::new();
                if m.fields.component_type != c.component_type {
                    d.push(format!(
                        "type {} → {}",
                        m.fields.component_type.as_str(),
                        c.component_type.as_str()
                    ));
                }
                if m.fields.internet_facing != c.internet_facing {
                    d.push(format!(
                        "internet-facing {} → {}",
                        m.fields.internet_facing, c.internet_facing
                    ));
                }
                if let Some(z) = &c.zone {
                    let current = m.fields.zone_id.and_then(zone_name);
                    if current.as_deref().map(key) != Some(key(z)) {
                        d.push(format!(
                            "zone {} → {}",
                            current.unwrap_or_else(|| "none".into()),
                            z
                        ));
                    }
                }
                if !d.is_empty() {
                    out.push(finding("changed", "component", &c.name, Some(d.join("; "))));
                }
            }
        }
    }
    for m in &arch.components {
        if !src
            .components
            .iter()
            .any(|c| key(&c.name) == key(&m.fields.name))
        {
            out.push(finding("removed", "component", &m.fields.name, None));
        }
    }
    let cname = |id| {
        arch.component(id)
            .map(|c| c.fields.name.clone())
            .unwrap_or_default()
    };
    let pair = |a: &str, b: &str| (key(a), key(b));
    let modelled: Vec<(String, String)> = arch
        .flows
        .iter()
        .map(|f| pair(&cname(f.fields.source_id), &cname(f.fields.target_id)))
        .collect();
    for f in &src.flows {
        if !modelled.contains(&pair(&f.source, &f.target)) {
            out.push(finding(
                "added",
                "flow",
                &format!("{} → {}", f.source, f.target),
                None,
            ));
        }
    }
    for f in &arch.flows {
        let (s, t) = (cname(f.fields.source_id), cname(f.fields.target_id));
        // Only flows between components the source knows can be called removed.
        let known = |n: &str| src.components.iter().any(|c| key(&c.name) == key(n));
        if known(&s)
            && known(&t)
            && !src
                .flows
                .iter()
                .any(|x| pair(&x.source, &x.target) == pair(&s, &t))
        {
            out.push(finding("removed", "flow", &format!("{s} → {t}"), None));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arch_import::{parse, Format};

    #[test]
    fn an_empty_model_sees_everything_as_added() {
        let p = parse(Format::Csv, "kind,name,type\ncomponent,A,api")
            .unwrap()
            .proposal;
        let d = diff(&Architecture::default(), &p);
        assert_eq!(d, vec![finding("added", "component", "A", None)]);
    }
}
