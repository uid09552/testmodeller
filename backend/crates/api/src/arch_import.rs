//! Parsing of architecture sources into a proposal of zones, components and flows (ADR 0056): a generic JSON
//! or CSV list and a Microsoft Threat Modeling Tool `.tm7` file. Pure: no I/O, nothing is saved here.
//!
//! Safety: input is limited to [`MAX_BYTES`]; XML with a DOCTYPE is rejected outright, so no DTD, external entity
//! or entity expansion is ever processed, and nesting and node counts are capped.

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use tm_domain::threat::services::Exposure;
use tm_domain::threat::{ArchComponentType, FlowRelationship, TriState, ZoneKind};

/// Largest accepted source.
pub const MAX_BYTES: usize = 2 * 1024 * 1024;
/// Most components, zones and flows in one import.
pub const MAX_COMPONENTS: usize = 500;
pub const MAX_ZONES: usize = 200;
pub const MAX_FLOWS: usize = 1000;
const MAX_DEPTH: usize = 64;
const MAX_NODES: usize = 200_000;

/// Source format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Tm7,
    Json,
    Csv,
    Terraform,
    Cloudformation,
    Bicep,
}

/// Why a source was refused.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum ParseError {
    #[error("the source is larger than 2 MiB")]
    TooLarge,
    #[error("XML with a DOCTYPE is not accepted")]
    Doctype,
    #[error("{0}")]
    Invalid(String),
}

pub(crate) fn invalid<T>(m: impl Into<String>) -> Result<T, ParseError> {
    Err(ParseError::Invalid(m.into()))
}

fn default_trust() -> u8 {
    2
}
fn default_kind() -> ZoneKind {
    ZoneKind::Other
}
fn default_relationship() -> FlowRelationship {
    FlowRelationship::SendsData
}

/// `ImportZone`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ZoneIn {
    pub name: String,
    #[serde(default = "default_kind")]
    pub kind: ZoneKind,
    #[serde(default = "default_trust")]
    pub trust_level: u8,
    #[serde(default)]
    pub description: Option<String>,
}

/// `ImportComponent`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ComponentIn {
    pub name: String,
    #[serde(rename = "type")]
    pub component_type: ArchComponentType,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub technology: Option<String>,
    #[serde(default)]
    pub internet_facing: bool,
    /// Zone name.
    #[serde(default)]
    pub zone: Option<String>,
    /// Services the component exposes (read from listeners and rules of infrastructure code).
    #[serde(default)]
    pub services: Vec<ServiceIn>,
}

/// `ImportService`: a service a component exposes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ServiceIn {
    pub name: String,
    #[serde(default)]
    pub protocol: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default = "default_exposure")]
    pub exposure: Exposure,
    #[serde(default)]
    pub authentication: Option<String>,
}

fn default_exposure() -> Exposure {
    Exposure::Internal
}

/// Most services one imported component may carry.
pub const MAX_SERVICES: usize = 20;

/// `ImportFlow`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FlowIn {
    /// Source component name.
    pub source: String,
    /// Target component name.
    pub target: String,
    #[serde(default = "default_relationship")]
    pub relationship: FlowRelationship,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub protocol: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub protocol_version: Option<String>,
    #[serde(default)]
    pub encrypted: Option<TriState>,
    /// `none`, `unknown` or a method.
    #[serde(default)]
    pub authentication: Option<String>,
}

impl FlowIn {
    /// A flow with only its ends; the caller sets what the source tells.
    pub fn new(source: String, target: String, relationship: FlowRelationship) -> Self {
        Self {
            source,
            target,
            relationship,
            label: None,
            protocol: None,
            port: None,
            protocol_version: None,
            encrypted: None,
            authentication: None,
        }
    }
}

/// `ArchitectureImport`: what an import would create, by name.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Proposal {
    #[serde(default)]
    pub zones: Vec<ZoneIn>,
    #[serde(default)]
    pub components: Vec<ComponentIn>,
    #[serde(default)]
    pub flows: Vec<FlowIn>,
}

/// A proposal and what to look at before accepting it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Parsed {
    pub proposal: Proposal,
    pub warnings: Vec<String>,
}

/// Parses a source.
pub fn parse(format: Format, content: &str) -> Result<Parsed, ParseError> {
    if content.len() > MAX_BYTES {
        return Err(ParseError::TooLarge);
    }
    let mut parsed = match format {
        Format::Json => Parsed {
            proposal: serde_json::from_str(content)
                .map_err(|e| ParseError::Invalid(format!("not a valid architecture list: {e}")))?,
            warnings: vec![],
        },
        Format::Csv => parse_csv(content)?,
        Format::Tm7 => parse_tm7(content)?,
        Format::Terraform => crate::arch_iac::parse(crate::arch_iac::Dialect::Terraform, content)?,
        Format::Cloudformation => {
            crate::arch_iac::parse(crate::arch_iac::Dialect::CloudFormation, content)?
        }
        Format::Bicep => crate::arch_iac::parse(crate::arch_iac::Dialect::Bicep, content)?,
    };
    tidy(&mut parsed)?;
    Ok(parsed)
}

fn blank(s: &mut Option<String>) {
    if s.as_deref().is_some_and(|v| v.trim().is_empty()) {
        *s = None;
    }
}

/// Checks and cleans a proposal that came from a client (the accept call).
pub fn validate(proposal: Proposal) -> Result<Parsed, ParseError> {
    let mut p = Parsed {
        proposal,
        warnings: vec![],
    };
    tidy(&mut p)?;
    Ok(p)
}

/// Trims names, drops duplicates and flows that name an unknown component, and checks the limits.
fn tidy(p: &mut Parsed) -> Result<(), ParseError> {
    let key = |s: &str| s.trim().to_lowercase();
    let mut seen = std::collections::HashSet::new();
    let mut zones = Vec::new();
    for mut z in std::mem::take(&mut p.proposal.zones) {
        z.name = z.name.trim().to_owned();
        blank(&mut z.description);
        if z.name.is_empty() || z.name.chars().count() > 120 {
            return invalid("a zone name must have 1 to 120 characters");
        }
        if z.trust_level > 5 {
            return invalid(format!("zone {}: trust level is 0 to 5", z.name));
        }
        if seen.insert(key(&z.name)) {
            zones.push(z);
        } else {
            p.warnings.push(format!(
                "Zone {} appears twice; the first one is kept.",
                z.name
            ));
        }
    }
    let mut seen = std::collections::HashSet::new();
    let mut comps = Vec::new();
    for mut c in std::mem::take(&mut p.proposal.components) {
        c.name = c.name.trim().to_owned();
        blank(&mut c.description);
        blank(&mut c.technology);
        blank(&mut c.zone);
        if c.name.is_empty() || c.name.chars().count() > 120 {
            return invalid("a component name must have 1 to 120 characters");
        }
        let mut names = std::collections::HashSet::new();
        c.services.retain_mut(|sv| {
            sv.name = sv.name.trim().to_owned();
            blank(&mut sv.protocol);
            blank(&mut sv.authentication);
            if sv.port == Some(0) {
                sv.port = None;
            }
            !sv.name.is_empty() && sv.name.chars().count() <= 120 && names.insert(key(&sv.name))
        });
        c.services.truncate(MAX_SERVICES);
        if let Some(z) = &c.zone {
            if !zones.iter().any(|x| key(&x.name) == key(z)) {
                p.warnings.push(format!(
                    "{}: zone {z} is not in the import; the zone is left empty.",
                    c.name
                ));
                c.zone = None;
            }
        }
        if seen.insert(key(&c.name)) {
            comps.push(c);
        } else {
            p.warnings.push(format!(
                "Component {} appears twice; the first one is kept.",
                c.name
            ));
        }
    }
    let mut flows = Vec::new();
    for mut f in std::mem::take(&mut p.proposal.flows) {
        f.source = f.source.trim().to_owned();
        f.target = f.target.trim().to_owned();
        blank(&mut f.label);
        blank(&mut f.protocol);
        blank(&mut f.protocol_version);
        blank(&mut f.authentication);
        if f.port == Some(0) {
            f.port = None;
        }
        let known = |n: &str| comps.iter().any(|c| key(&c.name) == key(n));
        if known(&f.source) && known(&f.target) {
            flows.push(f);
        } else {
            p.warnings.push(format!(
                "Flow {} → {} names a component that is not in the import; skipped.",
                f.source, f.target
            ));
        }
    }
    if zones.len() > MAX_ZONES || comps.len() > MAX_COMPONENTS || flows.len() > MAX_FLOWS {
        return invalid(format!(
            "at most {MAX_ZONES} zones, {MAX_COMPONENTS} components and {MAX_FLOWS} flows per import"
        ));
    }
    p.proposal = Proposal {
        zones,
        components: comps,
        flows,
    };
    Ok(())
}

// ---- CSV ----

/// Splits CSV text into records; quoted fields may hold commas, quotes (`""`) and newlines.
fn records(text: &str) -> Vec<Vec<String>> {
    let (mut out, mut row, mut field) = (Vec::new(), Vec::new(), String::new());
    let (mut quoted, mut chars) = (false, text.chars().peekable());
    while let Some(c) = chars.next() {
        match (c, quoted) {
            ('"', true) if chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            ('"', _) => quoted = !quoted,
            (',', false) => row.push(std::mem::take(&mut field)),
            ('\r', false) => {}
            ('\n', false) => {
                row.push(std::mem::take(&mut field));
                if row.iter().any(|f| !f.trim().is_empty()) {
                    out.push(std::mem::take(&mut row));
                } else {
                    row.clear();
                }
            }
            (c, _) => field.push(c),
        }
    }
    row.push(field);
    if row.iter().any(|f| !f.trim().is_empty()) {
        out.push(row);
    }
    out
}

/// Columns: `kind` (zone, component or flow), `name`, `type`, `zone`, `source`, `target`, `label`, `protocol`,
/// `port`, `protocolVersion`, `encrypted` (yes, no, unknown), `authentication`, `internetFacing`, `trust`. For a zone `type` is the zone kind; for a flow it is the relationship.
fn parse_csv(text: &str) -> Result<Parsed, ParseError> {
    let rows = records(text);
    let Some((head, rest)) = rows.split_first() else {
        return invalid("the CSV is empty");
    };
    let col = |n: &str| head.iter().position(|h| h.trim().eq_ignore_ascii_case(n));
    let Some(kind_col) = col("kind") else {
        return invalid("the CSV needs a header row with a kind column");
    };
    let get = |r: &[String], n: &str| {
        col(n)
            .and_then(|i| r.get(i))
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    };
    let mut p = Proposal::default();
    for (i, r) in rest.iter().enumerate() {
        let line = i + 2;
        let bad =
            |what: &str, v: &str| ParseError::Invalid(format!("line {line}: unknown {what} {v}"));
        match r.get(kind_col).map(|k| k.trim().to_lowercase()).as_deref() {
            Some("zone") => p.zones.push(ZoneIn {
                name: get(r, "name").ok_or_else(|| {
                    ParseError::Invalid(format!("line {line}: a zone needs a name"))
                })?,
                kind: match get(r, "type") {
                    Some(t) => t.parse().map_err(|_| bad("zone kind", &t))?,
                    None => ZoneKind::Other,
                },
                trust_level: match get(r, "trust") {
                    Some(t) => t.parse().map_err(|_| bad("trust level", &t))?,
                    None => default_trust(),
                },
                description: None,
            }),
            Some("component") => {
                let t = get(r, "type").ok_or_else(|| {
                    ParseError::Invalid(format!("line {line}: a component needs a type"))
                })?;
                p.components.push(ComponentIn {
                    name: get(r, "name").ok_or_else(|| {
                        ParseError::Invalid(format!("line {line}: a component needs a name"))
                    })?,
                    component_type: t.parse().map_err(|_| bad("component type", &t))?,
                    description: None,
                    technology: None,
                    internet_facing: get(r, "internetFacing")
                        .is_some_and(|v| matches!(v.to_lowercase().as_str(), "true" | "yes" | "1")),
                    zone: get(r, "zone"),
                    services: vec![],
                });
            }
            Some("flow") => p.flows.push(FlowIn {
                source: get(r, "source").ok_or_else(|| {
                    ParseError::Invalid(format!("line {line}: a flow needs a source"))
                })?,
                target: get(r, "target").ok_or_else(|| {
                    ParseError::Invalid(format!("line {line}: a flow needs a target"))
                })?,
                relationship: match get(r, "type") {
                    Some(t) => t.parse().map_err(|_| bad("relationship", &t))?,
                    None => default_relationship(),
                },
                label: get(r, "label"),
                protocol: get(r, "protocol"),
                port: match get(r, "port") {
                    Some(v) => Some(v.parse().map_err(|_| bad("port", &v))?),
                    None => None,
                },
                protocol_version: get(r, "protocolVersion"),
                encrypted: match get(r, "encrypted") {
                    Some(v) => Some(match v.to_lowercase().as_str() {
                        "yes" | "true" | "1" => TriState::Yes,
                        "no" | "false" | "0" => TriState::No,
                        "unknown" => TriState::Unknown,
                        _ => return Err(bad("encrypted value", &v)),
                    }),
                    None => None,
                },
                authentication: get(r, "authentication"),
            }),
            other => {
                return invalid(format!(
                    "line {line}: kind must be zone, component or flow, not {}",
                    other.unwrap_or("")
                ))
            }
        }
    }
    Ok(Parsed {
        proposal: p,
        warnings: vec![],
    })
}

// ---- Microsoft Threat Modeling Tool (.tm7) ----

struct Node {
    name: String,
    text: String,
    children: Vec<Node>,
}

impl Node {
    fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.name == name)
    }
    fn text_of(&self, name: &str) -> Option<&str> {
        self.child(name)
            .map(|c| c.text.trim())
            .filter(|t| !t.is_empty())
    }
    fn number(&self, name: &str) -> Option<f64> {
        self.text_of(name).and_then(|t| t.parse().ok())
    }
    fn all<'a>(&'a self, name: &str, out: &mut Vec<&'a Node>) {
        for c in &self.children {
            if c.name == name {
                out.push(c);
            }
            c.all(name, out);
        }
    }
}

fn local(raw: &[u8]) -> String {
    let s = String::from_utf8_lossy(raw);
    s.rsplit(':').next().unwrap_or("").to_owned()
}

fn dom(xml: &str) -> Result<Node, ParseError> {
    let mut reader = Reader::from_str(xml);
    let mut stack = vec![Node {
        name: String::new(),
        text: String::new(),
        children: vec![],
    }];
    let mut nodes = 0usize;
    loop {
        match reader.read_event() {
            Err(e) => return invalid(format!("not a valid .tm7 file: {e}")),
            Ok(Event::DocType(_)) => return Err(ParseError::Doctype),
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                nodes += 1;
                if stack.len() > MAX_DEPTH || nodes > MAX_NODES {
                    return invalid("the .tm7 file is nested too deeply or too large");
                }
                stack.push(Node {
                    name: local(e.name().as_ref()),
                    text: String::new(),
                    children: vec![],
                });
            }
            Ok(Event::Empty(e)) => {
                nodes += 1;
                if nodes > MAX_NODES {
                    return invalid("the .tm7 file is too large");
                }
                let n = Node {
                    name: local(e.name().as_ref()),
                    text: String::new(),
                    children: vec![],
                };
                stack.last_mut().expect("root").children.push(n);
            }
            Ok(Event::Text(t)) => {
                if let Ok(t) = t.unescape() {
                    stack.last_mut().expect("root").text.push_str(&t);
                }
            }
            Ok(Event::End(_)) => {
                let n = stack.pop().expect("balanced");
                match stack.last_mut() {
                    Some(parent) => parent.children.push(n),
                    None => return invalid("unbalanced XML"),
                }
            }
            _ => {}
        }
    }
    if stack.len() != 1 {
        return invalid("unbalanced XML");
    }
    Ok(stack.pop().expect("root"))
}

/// The display name of an element: the `Name` attribute, else the header, else the stencil's own name.
fn tm7_name(value: &Node) -> Option<String> {
    let mut attrs = Vec::new();
    if let Some(p) = value.child("Properties") {
        p.all("anyType", &mut attrs);
    }
    let named = attrs
        .iter()
        .find(|a| a.text_of("DisplayName") == Some("Name"))
        .and_then(|a| a.text_of("Value"));
    let header = attrs.first().and_then(|a| a.text_of("DisplayName"));
    named
        .or(header)
        .or_else(|| value.text_of("Name"))
        .map(str::to_owned)
}

/// The values of a flow's properties, by the TMT display name (case-insensitive, any language-neutral part kept).
fn tm7_properties(value: &Node) -> Vec<(String, String)> {
    let mut attrs = Vec::new();
    if let Some(p) = value.child("Properties") {
        p.all("anyType", &mut attrs);
    }
    attrs
        .iter()
        .filter_map(|a| {
            let n = a.text_of("DisplayName")?.trim().to_lowercase();
            let v = a.text_of("Value")?.trim().to_owned();
            (!v.is_empty()).then_some((n, v))
        })
        .collect()
}

/// Reads protocol, port, authentication and encryption from the properties of a TMT data flow. The template's
/// own properties are free text or a choice, so a value is matched to the catalogue and anything else is kept as text.
fn tm7_flow_properties(value: &Node, f: &mut FlowIn) {
    for (name, v) in tm7_properties(value) {
        let lower = v.to_lowercase();
        match name.as_str() {
            n if n.contains("protocol") && !n.contains("version") => f.protocol = Some(v),
            "port" | "destination port" => f.port = v.parse().ok(),
            n if n.contains("authenticat") => {
                f.authentication = Some(match lower.as_str() {
                    "no" | "none" | "false" | "not applicable" => "none".to_owned(),
                    "yes" | "true" => "authenticated".to_owned(),
                    _ => v,
                });
            }
            n if n.contains("encrypt") || n == "transport protocol encrypted" => {
                f.encrypted = match lower.as_str() {
                    "yes" | "true" => Some(TriState::Yes),
                    "no" | "false" => Some(TriState::No),
                    _ => None,
                };
            }
            _ => {}
        }
    }
}

/// A component read from the file: its guid, the component and the centre of its shape.
type Placed = (String, ComponentIn, Option<(f64, f64)>);

struct Shape {
    guid: String,
    kind: String,
    name: String,
    rect: Option<(f64, f64, f64, f64)>,
}

fn shapes(root: &Node, container: &str) -> Vec<Shape> {
    let mut holders = Vec::new();
    root.all(container, &mut holders);
    let mut out = Vec::new();
    for h in holders {
        for kv in h
            .children
            .iter()
            .filter(|c| c.name == "KeyValueOfguidanyType")
        {
            let (Some(guid), Some(value)) = (kv.text_of("Key"), kv.child("Value")) else {
                continue;
            };
            let rect = match (
                value.number("Left"),
                value.number("Top"),
                value.number("Width"),
                value.number("Height"),
            ) {
                (Some(l), Some(t), Some(w), Some(h)) => Some((l, t, w, h)),
                _ => None,
            };
            out.push(Shape {
                guid: guid.to_owned(),
                kind: value.text_of("GenericTypeId").unwrap_or("").to_owned(),
                name: tm7_name(value).unwrap_or_default(),
                rect,
            });
        }
    }
    out
}

fn parse_tm7(xml: &str) -> Result<Parsed, ParseError> {
    let root = dom(xml)?;
    let mut warnings = Vec::new();
    let borders = shapes(&root, "Borders");
    let mut zones = Vec::new();
    let mut boxes = Vec::new();
    let mut comps: Vec<Placed> = Vec::new();
    for b in &borders {
        if b.kind == "GE.TB.B" {
            let name = if b.name.is_empty() {
                format!("Boundary {}", zones.len() + 1)
            } else {
                b.name.clone()
            };
            zones.push(ZoneIn {
                name: name.clone(),
                kind: ZoneKind::Other,
                trust_level: default_trust(),
                description: None,
            });
            if let Some(r) = b.rect {
                boxes.push((name, r));
            }
        } else if b.kind == "GE.TB.L" {
            warnings.push(format!(
                "The boundary line {} was skipped; draw it as a zone instead.",
                b.name
            ));
        } else {
            let (ty, label) = match b.kind.as_str() {
                "GE.EI" => (ArchComponentType::ExternalSystem, "external interactor"),
                "GE.P" | "GE.P.M" => (ArchComponentType::Service, "process"),
                "GE.DS" | "GE.DS.R" => {
                    let n = b.name.to_lowercase();
                    (
                        if n.contains("sql") || n.contains("db") || n.contains("database") {
                            ArchComponentType::RelationalDatabase
                        } else {
                            ArchComponentType::FileStore
                        },
                        "data store",
                    )
                }
                other => {
                    warnings.push(format!(
                        "{}: unknown stencil {other}; imported as an external system.",
                        b.name
                    ));
                    (ArchComponentType::ExternalSystem, "stencil")
                }
            };
            let name = if b.name.is_empty() {
                format!("Unnamed {label}")
            } else {
                b.name.clone()
            };
            let centre = b.rect.map(|(l, t, w, h)| (l + w / 2.0, t + h / 2.0));
            comps.push((
                b.guid.clone(),
                ComponentIn {
                    name,
                    component_type: ty,
                    description: None,
                    technology: None,
                    internet_facing: b.kind == "GE.EI",
                    zone: None,
                    services: vec![],
                },
                centre,
            ));
        }
    }
    // A component sits in the smallest boundary that contains its centre.
    for (_, c, centre) in &mut comps {
        if let Some((x, y)) = *centre {
            c.zone = boxes
                .iter()
                .filter(|(_, (l, t, w, h))| x >= *l && x <= l + w && y >= *t && y <= t + h)
                .min_by(|a, b| (a.1 .2 * a.1 .3).total_cmp(&(b.1 .2 * b.1 .3)))
                .map(|(n, _)| n.clone());
        }
    }
    let mut flows = Vec::new();
    let mut holders = Vec::new();
    root.all("Lines", &mut holders);
    for h in holders {
        for kv in h
            .children
            .iter()
            .filter(|c| c.name == "KeyValueOfguidanyType")
        {
            let Some(v) = kv.child("Value") else { continue };
            if v.text_of("GenericTypeId") != Some("GE.DF") {
                continue;
            }
            let find = |g: Option<&str>| {
                g.and_then(|g| comps.iter().find(|(id, _, _)| id == g))
                    .map(|(_, c, _)| c.name.clone())
            };
            match (find(v.text_of("SourceGuid")), find(v.text_of("TargetGuid"))) {
                (Some(source), Some(target)) => {
                    let mut f = FlowIn::new(source, target, default_relationship());
                    f.label = tm7_name(v);
                    tm7_flow_properties(v, &mut f);
                    flows.push(f);
                }
                _ => warnings.push("A data flow with an unknown end was skipped.".to_owned()),
            }
        }
    }
    if comps.is_empty() {
        return invalid("no stencils found: this does not look like a .tm7 file");
    }
    if !zones.is_empty() {
        warnings.push(
            "Review the trust level and kind of each zone; the file does not carry them."
                .to_owned(),
        );
    }
    Ok(Parsed {
        proposal: Proposal {
            zones,
            components: comps.into_iter().map(|(_, c, _)| c).collect(),
            flows,
        },
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TM7: &str = r#"<?xml version="1.0"?>
<ThreatModel xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><DrawingSurfaceList><DrawingSurfaceModel>
<Borders>
 <KeyValueOfguidanyType><Key>b1</Key><Value i:type="BorderBoundary"><GenericTypeId>GE.TB.B</GenericTypeId><Height>300</Height><Left>0</Left><Top>0</Top><Width>400</Width>
  <Properties><anyType i:type="HeaderDisplayAttribute"><DisplayName>Internal</DisplayName></anyType></Properties></Value></KeyValueOfguidanyType>
 <KeyValueOfguidanyType><Key>p1</Key><Value i:type="StencilRectangle"><GenericTypeId>GE.P</GenericTypeId><Height>50</Height><Left>10</Left><Top>10</Top><Width>50</Width>
  <Properties><anyType i:type="HeaderDisplayAttribute"><DisplayName>Web API</DisplayName></anyType>
  <anyType i:type="StringDisplayAttribute"><DisplayName>Name</DisplayName><Value>Orders API</Value></anyType></Properties></Value></KeyValueOfguidanyType>
 <KeyValueOfguidanyType><Key>d1</Key><Value i:type="StencilParallelLines"><GenericTypeId>GE.DS</GenericTypeId><Height>50</Height><Left>500</Left><Top>10</Top><Width>50</Width>
  <Properties><anyType i:type="StringDisplayAttribute"><DisplayName>Name</DisplayName><Value>Orders DB</Value></anyType></Properties></Value></KeyValueOfguidanyType>
</Borders>
<Lines><KeyValueOfguidanyType><Key>l1</Key><Value i:type="Connector"><GenericTypeId>GE.DF</GenericTypeId><SourceGuid>p1</SourceGuid><TargetGuid>d1</TargetGuid>
  <Properties><anyType i:type="StringDisplayAttribute"><DisplayName>Name</DisplayName><Value>Query</Value></anyType></Properties></Value></KeyValueOfguidanyType></Lines>
</DrawingSurfaceModel></DrawingSurfaceList></ThreatModel>"#;

    #[test]
    fn a_tm7_file_gives_zones_components_and_flows() {
        let p = parse(Format::Tm7, TM7).unwrap();
        assert_eq!(p.proposal.zones[0].name, "Internal");
        let api = &p.proposal.components[0];
        assert_eq!(
            (api.name.as_str(), api.zone.as_deref()),
            ("Orders API", Some("Internal"))
        );
        let db = &p.proposal.components[1];
        assert_eq!(
            (db.component_type, db.zone.as_deref()),
            (ArchComponentType::RelationalDatabase, None)
        );
        assert_eq!(p.proposal.flows[0].label.as_deref(), Some("Query"));
        assert!(p.warnings.iter().any(|w| w.contains("trust level")));
    }

    #[test]
    fn tm7_flow_properties_give_protocol_port_authentication_and_encryption() {
        let props = r#"<anyType i:type="StringDisplayAttribute"><DisplayName>Name</DisplayName><Value>Query</Value></anyType>
  <anyType i:type="StringDisplayAttribute"><DisplayName>Protocol</DisplayName><Value>HTTPS</Value></anyType>
  <anyType i:type="StringDisplayAttribute"><DisplayName>Destination Port</DisplayName><Value>8443</Value></anyType>
  <anyType i:type="StringDisplayAttribute"><DisplayName>Destination Authenticated</DisplayName><Value>No</Value></anyType>
  <anyType i:type="StringDisplayAttribute"><DisplayName>Provides Encryption</DisplayName><Value>Yes</Value></anyType>"#;
        let xml = TM7.replacen(
            r#"<anyType i:type="StringDisplayAttribute"><DisplayName>Name</DisplayName><Value>Query</Value></anyType>"#,
            props,
            1,
        );
        let f = &parse(Format::Tm7, &xml).unwrap().proposal.flows[0];
        assert_eq!(f.protocol.as_deref(), Some("HTTPS"));
        assert_eq!(f.port, Some(8443));
        assert_eq!(f.authentication.as_deref(), Some("none"));
        assert_eq!(f.encrypted, Some(TriState::Yes));
        // A file without these properties leaves them unset.
        let f = &parse(Format::Tm7, TM7).unwrap().proposal.flows[0];
        assert_eq!(
            (f.protocol.as_deref(), f.port, f.encrypted),
            (None, None, None)
        );
    }

    #[test]
    fn csv_flows_carry_port_version_encryption_and_authentication() {
        let csv =
            "kind,name,type,source,target,protocol,port,protocolVersion,encrypted,authentication\n\
                   component,Web,web-frontend,,,,,,,\n\
                   component,API,api,,,,,,,\n\
                   flow,,calls,Web,API,https,8443,TLS 1.3,yes,oauth2\n\
                   flow,,calls,API,Web,ftp,21,,no,none\n";
        let p = parse(Format::Csv, csv).unwrap();
        let f = &p.proposal.flows[0];
        assert_eq!(
            (
                f.port,
                f.protocol_version.as_deref(),
                f.encrypted,
                f.authentication.as_deref()
            ),
            (
                Some(8443),
                Some("TLS 1.3"),
                Some(TriState::Yes),
                Some("oauth2")
            )
        );
        assert_eq!(p.proposal.flows[1].encrypted, Some(TriState::No));
        let bad = "kind,name,type,source,target,port\nflow,,calls,A,B,https\n";
        assert!(parse(Format::Csv, bad).is_err());
        let bad = "kind,source,target,encrypted\nflow,A,B,maybe\n";
        assert!(parse(Format::Csv, bad).is_err());
    }

    #[test]
    fn xml_with_a_doctype_is_refused() {
        let x = r#"<?xml version="1.0"?><!DOCTYPE t [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>"#;
        assert_eq!(parse(Format::Tm7, x), Err(ParseError::Doctype));
        assert!(parse(Format::Tm7, "<a/>").is_err());
    }

    #[test]
    fn csv_rows_become_zones_components_and_flows() {
        let csv = "kind,name,type,zone,source,target,internetFacing,trust\n\
                   zone,Internal,internal,,,,,3\n\
                   component,\"Web, public\",web-frontend,Internal,,,yes,\n\
                   component,API,api,Nowhere,,,,\n\
                   flow,,calls,,\"Web, public\",API,,\n\
                   flow,,calls,,API,Ghost,,\n";
        let p = parse(Format::Csv, csv).unwrap();
        assert_eq!(p.proposal.zones[0].trust_level, 3);
        assert_eq!(p.proposal.components[0].name, "Web, public");
        assert!(p.proposal.components[0].internet_facing);
        assert_eq!(p.proposal.components[1].zone, None, "unknown zone dropped");
        assert_eq!(p.proposal.flows.len(), 1, "flow to a ghost is skipped");
        assert_eq!(p.warnings.len(), 2);
    }

    #[test]
    fn csv_names_the_line_of_a_mistake() {
        let e = parse(Format::Csv, "kind,name,type\ncomponent,X,mainframe").unwrap_err();
        assert!(e.to_string().contains("line 2"), "{e}");
    }

    #[test]
    fn json_is_checked_and_duplicates_are_dropped() {
        let j = r#"{"components":[{"name":"A","type":"api"},{"name":"a","type":"service"}]}"#;
        let p = parse(Format::Json, j).unwrap();
        assert_eq!(p.proposal.components.len(), 1);
        assert!(parse(
            Format::Json,
            r#"{"components":[{"name":"A","type":"mainframe"}]}"#
        )
        .is_err());
        assert!(parse(Format::Json, r#"{"nope":1}"#).is_err());
    }
}
