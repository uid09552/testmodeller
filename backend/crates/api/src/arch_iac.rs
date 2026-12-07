//! Infrastructure-as-code sources for the architecture import (ADR 0059): Terraform (HCL resource blocks),
//! CloudFormation (JSON or YAML) and Bicep. Pure and conservative: only resource *declarations* and which other
//! resources a block names are read. Nothing is evaluated, no module, file or URL is followed, and anything that is not
//! architecture (security groups, policies, listeners, …) is skipped with one warning. Components are *proposals*:
//! the person reviews them before anything is saved (rule 8).

use std::collections::HashMap;

use tm_domain::threat::protocols;
use tm_domain::threat::services::Exposure;
use tm_domain::threat::{ArchComponentType as T, FlowRelationship, ZoneKind};

use crate::arch_import::{
    invalid, ComponentIn, FlowIn, ParseError, Parsed, Proposal, ServiceIn, ZoneIn, MAX_SERVICES,
};

/// One declared resource.
struct Res {
    /// Unique key (`type.name` in Terraform, the logical id or symbolic name otherwise).
    id: String,
    /// Display name.
    name: String,
    rtype: String,
    /// Text of the block, searched for names of other resources.
    body: String,
}

enum Class {
    Skip,
    Zone,
    Alias,
    Comp(T, bool),
}

fn tokens(rtype: &str) -> Vec<String> {
    rtype
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
        .collect()
}

fn classify(rtype: &str) -> Class {
    let t = tokens(rtype);
    let has = |ws: &[&str]| t.iter().any(|x| ws.contains(&x.as_str()));
    let pre = |ws: &[&str]| t.iter().any(|x| ws.iter().any(|w| x.starts_with(w)));
    let lower = rtype.to_lowercase();
    if is_security_group(rtype) {
        return Class::Skip;
    }
    if lower == "aws_vpc"
        || lower == "aws::ec2::vpc"
        || lower == "azurerm_virtual_network"
        || lower.starts_with("microsoft.network/virtualnetworks") && !lower.contains("/subnets")
        || lower == "google_compute_network"
    {
        return Class::Zone;
    }
    if has(&["subnet", "subnets", "subnetwork"]) {
        return Class::Alias;
    }
    if has(&[
        "listener",
        "rule",
        "rules",
        "attachment",
        "association",
        "policy",
        "role",
        "route",
        "routes",
        "acl",
        "profile",
        "interface",
        "interfaces",
        "volume",
        "version",
        "permission",
        "mapping",
        "stage",
        "deployment",
        "resource",
        "method",
        "integration",
        "record",
        "group",
        "groups",
        "ip",
        "eip",
        "address",
        "addresses",
        "tag",
        "tags",
        "alarm",
        "metric",
        "dashboard",
        "log",
        "logs",
        "target",
        "gateway",
        "nat",
    ]) && !pre(&["apigateway", "applicationgateway", "frontdoor"])
        && !has(&["autoscaling"])
    {
        return Class::Skip;
    }
    let c = |t: T, public: bool| Class::Comp(t, public);
    if pre(&[
        "apigateway",
        "apimanagement",
        "elasticloadbalancing",
        "applicationgateways",
        "cloudfront",
        "frontdoor",
    ]) || has(&["lb", "alb", "nlb", "loadbalancer", "balancer", "cdn", "api"])
        && has(&["gateway", "management", "lb"])
    {
        return c(T::ApiGateway, true);
    }
    if has(&["amplify", "staticsites", "static"]) {
        return c(T::WebFrontend, true);
    }
    if has(&["kms", "key"]) && !has(&["vault"]) {
        return c(T::KeyManagement, false);
    }
    if pre(&["secretsmanager", "keyvault", "vaults"])
        || (has(&["secrets", "vault"]) || has(&["ssm"]) && has(&["parameter"]))
    {
        return c(T::SecretsManager, false);
    }
    if has(&["cognito", "b2c", "oidc"])
        || pre(&["azuread", "activedirectory"])
        || has(&["identity"]) && has(&["provider"])
    {
        return c(T::IdentityProvider, false);
    }
    if has(&["elasticache", "redis", "memcached", "cache"]) {
        return c(T::Cache, false);
    }
    if has(&["elasticsearch", "opensearch"]) || pre(&["searchservices"]) {
        return c(T::SearchIndex, false);
    }
    if pre(&[
        "rds",
        "dynamodb",
        "docdb",
        "documentdb",
        "redshift",
        "cosmos",
        "mysql",
        "postgres",
        "mariadb",
        "sql",
        "aurora",
        "neptune",
        "spanner",
        "bigtable",
    ]) || has(&["db", "database", "databases", "rds"])
    {
        return c(T::RelationalDatabase, false);
    }
    if pre(&["s3", "storageaccount", "bucket", "blob"]) || has(&["storage", "bucket"]) {
        return c(T::ObjectStorage, false);
    }
    if has(&["efs", "fsx", "share", "shares"]) {
        return c(T::FileStore, false);
    }
    if has(&["backup", "vault"]) && has(&["backup"]) {
        return c(T::Backup, false);
    }
    if pre(&[
        "sqs",
        "sns",
        "kinesis",
        "servicebus",
        "eventhub",
        "pubsub",
        "msk",
        "kafka",
        "queue",
        "topic",
        "eventbridge",
        "mq",
    ]) {
        return c(T::MessageBroker, false);
    }
    if pre(&["lambda", "cloudfunctions", "functionapp"]) || has(&["function", "functions"]) {
        return c(T::ServerlessFunction, false);
    }
    if pre(&[
        "eks",
        "ecs",
        "kubernetes",
        "aks",
        "managedclusters",
        "gke",
        "cluster",
    ]) {
        return c(T::ContainerPlatform, false);
    }
    if pre(&["codepipeline", "codebuild", "devops", "pipeline"]) {
        return c(T::CicdPipeline, false);
    }
    if has(&[
        "instance",
        "instances",
        "ec2",
        "virtualmachine",
        "virtualmachines",
        "vm",
        "appservice",
        "app",
        "sites",
        "fargate",
        "lightsail",
        "containerapp",
        "containerapps",
        "autoscaling",
        "service",
        "task",
        "definition",
        "web",
    ]) {
        return c(T::Service, false);
    }
    Class::Skip
}

fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Whether `needle` occurs in `hay` as a whole identifier (not inside a longer one).
fn mentions(hay: &str, needle: &str) -> bool {
    let mut from = 0;
    while let Some(i) = hay[from..].find(needle) {
        let s = from + i;
        let e = s + needle.len();
        let before = hay[..s]
            .chars()
            .next_back()
            .is_none_or(|c| !is_word(c) && c != '-');
        let after = hay[e..].chars().next().is_none_or(|c| !is_word(c));
        if before && after {
            return true;
        }
        from = e;
    }
    false
}

/// Net brace depth change of a line, ignoring braces in double-quoted strings.
fn depth_change(line: &str) -> i32 {
    let (mut d, mut quote, mut esc) = (0, None::<char>, false);
    for ch in line.chars() {
        match quote {
            Some(q) if esc => {
                esc = false;
                let _ = q;
            }
            Some(_) if ch == '\\' => esc = true,
            Some(q) if ch == q => quote = None,
            Some(_) => {}
            None if ch == '"' || ch == '\'' => quote = Some(ch),
            None if ch == '{' => d += 1,
            None if ch == '}' => d -= 1,
            None => {}
        }
    }
    d
}

/// Blocks that start with a header recognised by `header` (returns id, name, type) and end where braces balance.
fn blocks(text: &str, header: impl Fn(&str) -> Option<(String, String, String)>) -> Vec<Res> {
    let mut out: Vec<Res> = Vec::new();
    let mut cur: Option<(Res, i32)> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some((res, depth)) = cur.as_mut() {
            res.body.push_str(line);
            res.body.push('\n');
            *depth += depth_change(line);
            if *depth <= 0 {
                out.push(cur.take().map(|(r, _)| r).unwrap());
            }
        } else if let Some((id, name, rtype)) = header(trimmed) {
            let depth = depth_change(trimmed);
            let res = Res {
                id,
                name,
                rtype,
                body: String::new(),
            };
            if depth <= 0 && trimmed.contains('{') {
                out.push(res);
            } else {
                cur = Some((res, depth));
            }
        }
    }
    if let Some((r, _)) = cur {
        out.push(r);
    }
    out
}

fn quoted(s: &str) -> Vec<&str> {
    let mut v = Vec::new();
    let mut rest = s;
    while let Some(i) = rest.find(['"', '\'']) {
        let q = rest.as_bytes()[i] as char;
        let after = &rest[i + 1..];
        match after.find(q) {
            Some(j) => {
                v.push(&after[..j]);
                rest = &after[j + 1..];
            }
            None => break,
        }
    }
    v
}

fn terraform(text: &str) -> Vec<Res> {
    blocks(text, |l| {
        let rest = l.strip_prefix("resource")?;
        if !rest.starts_with([' ', '\t']) {
            return None;
        }
        let q = quoted(rest);
        let (t, n) = (q.first()?, q.get(1)?);
        Some((format!("{t}.{n}"), (*n).to_owned(), (*t).to_owned()))
    })
}

fn bicep(text: &str) -> Vec<Res> {
    blocks(text, |l| {
        let rest = l.strip_prefix("resource")?;
        if !rest.starts_with([' ', '\t']) {
            return None;
        }
        let sym = rest.split_whitespace().next()?.to_owned();
        let t = quoted(rest).into_iter().next()?;
        let rtype = t.split('@').next().unwrap_or(t).to_owned();
        Some((sym.clone(), sym, rtype))
    })
}

fn cloudformation(text: &str) -> Result<Vec<Res>, ParseError> {
    if text.trim_start().starts_with('{') {
        let v: serde_json::Value = serde_json::from_str(text)
            .map_err(|e| ParseError::Invalid(format!("not valid CloudFormation JSON: {e}")))?;
        let Some(map) = v.get("Resources").and_then(|r| r.as_object()) else {
            return invalid("the template has no Resources section");
        };
        return Ok(map
            .iter()
            .filter_map(|(id, r)| {
                let t = r.get("Type")?.as_str()?.to_owned();
                Some(Res {
                    id: id.clone(),
                    name: id.clone(),
                    rtype: t,
                    body: serde_json::to_string_pretty(r).unwrap_or_default(),
                })
            })
            .collect());
    }
    // YAML: the keys one level under `Resources:`; `Type:` is read from each block.
    let mut out: Vec<Res> = Vec::new();
    let mut in_resources = false;
    let mut child_indent: Option<usize> = None;
    for line in text.lines() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        if indent == 0 {
            in_resources = line.trim_end() == "Resources:";
            child_indent = None;
            continue;
        }
        if !in_resources {
            continue;
        }
        let ci = *child_indent.get_or_insert(indent);
        let t = line.trim();
        if indent == ci && t.ends_with(':') && !t.starts_with('-') {
            let id = t.trim_end_matches(':').trim_matches(['"', '\'']).to_owned();
            out.push(Res {
                id: id.clone(),
                name: id,
                rtype: String::new(),
                body: String::new(),
            });
        } else if let Some(r) = out.last_mut() {
            if r.rtype.is_empty() && indent == ci + (indent - ci).min(4) {
                if let Some(v) = t.strip_prefix("Type:") {
                    r.rtype = v.trim().trim_matches(['"', '\'']).to_owned();
                    continue;
                }
            }
            r.body.push_str(line);
            r.body.push('\n');
        }
    }
    out.retain(|r| !r.rtype.is_empty());
    if out.is_empty() {
        return invalid("the template has no Resources section");
    }
    Ok(out)
}

// ---- Rules and listeners (ADR 0071) ----

/// An inbound rule that opens one port.
struct Rule {
    port: u16,
    /// Reachable from anywhere (`0.0.0.0/0`, `*`, Internet).
    open: bool,
    /// Resources the rule names: the security groups that may reach it.
    named: Vec<usize>,
}

/// `key: value` or `key = value` of a line: lower-case key without quotes, value as written.
fn key_value(line: &str) -> Option<(String, String)> {
    let t = line.trim().trim_start_matches("- ").trim();
    let i = t.find([':', '='])?;
    let key = t[..i]
        .trim()
        .trim_matches(['"', '\''])
        .to_lowercase()
        .replace('_', "");
    let value = t[i + 1..].trim().trim_end_matches(',').to_owned();
    (!key.is_empty() && !key.contains(' ')).then_some((key, value))
}

fn numbers(v: &str) -> Vec<u32> {
    v.split(|c: char| !c.is_ascii_digit())
        .filter_map(|n| n.parse().ok())
        .collect()
}

/// The inbound rules of a security group, network security group or firewall block, or of a rule resource. The text is
/// cut into chunks at nested blocks and list items; each chunk is one rule, read in any key order.
fn rules_of(rtype: &str, body: &str, res: &[Res], me: usize) -> Vec<Rule> {
    let mut chunks: Vec<(bool, String)> = Vec::new();
    let mut inbound = !rtype.to_lowercase().contains("egress");
    let mut cur = (inbound, String::new());
    for line in body.lines() {
        let t = line.trim();
        let low = t.to_lowercase();
        let opener = t.ends_with(['{', '[', ':']);
        if opener && low.contains("ingress") {
            inbound = true;
        } else if opener && low.contains("egress") {
            inbound = false;
        }
        if t.starts_with("- ") || t.starts_with('{') || (t.ends_with('{') && !cur.1.is_empty()) {
            chunks.push(std::mem::replace(&mut cur, (inbound, String::new())));
        }
        cur.1.push_str(line);
        cur.1.push('\n');
    }
    chunks.push(cur);
    let mut out = Vec::new();
    for (mut inbound, text) in chunks {
        let (mut from, mut to, mut open, mut deny) = (None, None, false, false);
        for line in text.lines() {
            let Some((k, v)) = key_value(line) else {
                continue;
            };
            let vl = v.to_lowercase();
            match k.as_str() {
                "fromport" => from = numbers(&v).first().copied(),
                "toport" => to = numbers(&v).first().copied(),
                "ports" | "destinationportrange" | "destinationportranges" | "port" => {
                    if let Some(n) = numbers(&v).first() {
                        from = from.or(Some(*n));
                        to = to.or(Some(*n));
                    }
                }
                "type" | "direction" => {
                    if vl.contains("egress") || vl.contains("outbound") {
                        inbound = false;
                    }
                }
                "access" if vl.contains("deny") => deny = true,
                "sourceaddressprefix" | "sourceaddressprefixes"
                    if ["*", "internet", "any"]
                        .iter()
                        .any(|w| vl.trim_matches(['"', '\'']) == *w) =>
                {
                    open = true;
                }
                _ => {}
            }
            if vl.contains("0.0.0.0/0") || vl.contains("::/0") {
                open = true;
            }
        }
        let (Some(f), Some(t)) = (from, to.or(from)) else {
            continue;
        };
        if !inbound || deny || f == 0 || f > 65535 || t.saturating_sub(f) > 10 {
            continue;
        }
        let named = (0..res.len())
            .filter(|&j| j != me && mentions(&text, &res[j].id))
            .collect();
        out.push(Rule {
            port: f as u16,
            open,
            named,
        });
    }
    out
}

/// A first value of `key` (case-insensitive, without underscores) in a block.
fn first_value(body: &str, keys: &[&str]) -> Option<String> {
    body.lines().find_map(|l| {
        let (k, v) = key_value(l)?;
        keys.contains(&k.as_str())
            .then(|| v.trim_matches(['"', '\'', ',']).to_owned())
            .filter(|v| !v.is_empty())
    })
}

fn is_security_group(rtype: &str) -> bool {
    let l = rtype.to_lowercase().replace('_', "");
    l.contains("securitygroup")
        || l.contains("networksecuritygroup")
        || l.contains("computefirewall")
}

/// Adds the service a port opens to a component, once per name; the protocol is a guess from the default port.
fn add_service(
    c: &mut ComponentIn,
    port: u16,
    proto: Option<&str>,
    exposure: Exposure,
    guessed: &mut usize,
) {
    if c.services.len() >= MAX_SERVICES {
        return;
    }
    let found = proto
        .and_then(protocols::match_text)
        .or_else(|| protocols::by_default_port(port));
    if proto.is_none() {
        *guessed += 1;
    }
    let name = match found {
        Some(p) => format!("{} {port}", p.name),
        None => format!("Port {port}"),
    };
    if c.services.iter().any(|s| s.name == name) {
        return;
    }
    c.services.push(ServiceIn {
        name,
        protocol: found.map(|p| p.key.to_owned()),
        port: Some(port),
        exposure,
        authentication: None,
    });
}

/// Services and flow protocols from security rules, listeners and gateways.
fn read_rules(
    res: &[Res],
    classes: &[Class],
    refs: &dyn Fn(usize) -> Vec<usize>,
    display: &dyn Fn(&Res) -> String,
    proposal: &mut Proposal,
    warnings: &mut Vec<String>,
) {
    let comp_pos: HashMap<String, usize> = proposal
        .components
        .iter()
        .enumerate()
        .map(|(i, c)| (c.name.clone(), i))
        .collect();
    let users_of = |sg: usize| -> Vec<usize> {
        (0..res.len())
            .filter(|&i| matches!(classes[i], Class::Comp(..)) && refs(i).contains(&sg))
            .collect()
    };
    let mut guessed = 0usize;
    let (mut services, mut flows) = (0usize, 0usize);
    for (i, r) in res.iter().enumerate() {
        if !matches!(classes[i], Class::Skip) {
            continue;
        }
        let lower = r.rtype.to_lowercase();
        if is_security_group(&r.rtype) {
            // A rule resource points at its group; a group carries its own rules.
            let is_rule = lower.contains("rule");
            let rules = rules_of(&r.rtype, &r.body, res, i);
            for rule in rules {
                let groups: Vec<usize> = if is_rule {
                    let sg: Vec<usize> = refs(i)
                        .into_iter()
                        .filter(|&j| is_security_group(&res[j].rtype))
                        .collect();
                    sg.first().copied().into_iter().collect()
                } else {
                    vec![i]
                };
                let sources: Vec<usize> = rule
                    .named
                    .iter()
                    .copied()
                    .filter(|&j| is_security_group(&res[j].rtype) && !groups.contains(&j))
                    .collect();
                for g in groups {
                    for c in users_of(g) {
                        let Some(&pos) = comp_pos.get(&display(&res[c])) else {
                            continue;
                        };
                        let exposure = if rule.open {
                            Exposure::Internet
                        } else {
                            Exposure::Internal
                        };
                        let before = proposal.components[pos].services.len();
                        add_service(
                            &mut proposal.components[pos],
                            rule.port,
                            None,
                            exposure,
                            &mut guessed,
                        );
                        services += proposal.components[pos].services.len() - before;
                        for src in &sources {
                            for d in users_of(*src).into_iter().filter(|&d| d != c) {
                                let (from, to) = (display(&res[d]), display(&res[c]));
                                let p = protocols::by_default_port(rule.port);
                                let existing = proposal
                                    .flows
                                    .iter_mut()
                                    .find(|f| f.source == from && f.target == to);
                                let flow = match existing {
                                    Some(f) => f,
                                    None => {
                                        proposal.flows.push(FlowIn::new(
                                            from,
                                            to,
                                            FlowRelationship::SendsData,
                                        ));
                                        proposal.flows.last_mut().expect("just pushed")
                                    }
                                };
                                if flow.port.is_none() {
                                    flow.port = Some(rule.port);
                                    flow.protocol = p.map(|p| p.key.to_owned());
                                    flows += 1;
                                }
                            }
                        }
                    }
                }
            }
        } else if lower.contains("listener") && !lower.contains("rule") {
            let Some(lb) = refs(i)
                .into_iter()
                .find(|&j| matches!(classes[j], Class::Comp(..)))
            else {
                continue;
            };
            let Some(&pos) = comp_pos.get(&display(&res[lb])) else {
                continue;
            };
            let port =
                first_value(&r.body, &["port", "frontendport"]).and_then(|v| v.parse::<u16>().ok());
            let proto = first_value(&r.body, &["protocol"]);
            let port = port.or_else(|| {
                proto
                    .as_deref()
                    .and_then(protocols::match_text)
                    .and_then(|p| p.default_port)
            });
            if let Some(port) = port {
                let public = matches!(classes[lb], Class::Comp(_, true));
                let exposure = if public {
                    Exposure::Internet
                } else {
                    Exposure::Internal
                };
                let before = proposal.components[pos].services.len();
                add_service(
                    &mut proposal.components[pos],
                    port,
                    proto.as_deref(),
                    exposure,
                    &mut guessed,
                );
                services += proposal.components[pos].services.len() - before;
            }
        }
    }
    // Gateways and ingresses that name a certificate serve HTTPS; the port is the default.
    for (i, r) in res.iter().enumerate() {
        let Class::Comp(_, public) = classes[i] else {
            continue;
        };
        let l = r.rtype.to_lowercase();
        let gw = [
            "ingress",
            "apigateway",
            "api_gateway",
            "apimanagement",
            "applicationgateway",
        ]
        .iter()
        .any(|w| l.contains(w));
        let body = r.body.to_lowercase();
        let Some(&pos) = comp_pos.get(&display(r)) else {
            continue;
        };
        if gw
            && proposal.components[pos].services.is_empty()
            && ["tls", "certificate", "ssl"]
                .iter()
                .any(|w| body.contains(w))
        {
            let exposure = if public {
                Exposure::Internet
            } else {
                Exposure::Internal
            };
            add_service(
                &mut proposal.components[pos],
                443,
                Some("https"),
                exposure,
                &mut guessed,
            );
            services += 1;
            guessed += 1;
        }
    }
    if services + flows > 0 {
        warnings.push(format!(
            "Read {services} services and {flows} flow protocols from rules, listeners and gateways. Protocols marked by default port are guesses (a rule opens a port, not a protocol): check them before accepting."
        ));
    }
    let _ = guessed;
}

/// Which IaC dialect to read.
#[derive(Clone, Copy)]
pub enum Dialect {
    Terraform,
    CloudFormation,
    Bicep,
}

/// Reads declarations into a proposal: zones for networks, components for architecture resources, and flows
/// (`depends-on`) wherever one component's block names another.
pub fn parse(d: Dialect, text: &str) -> Result<Parsed, ParseError> {
    let res = match d {
        Dialect::Terraform => terraform(text),
        Dialect::Bicep => bicep(text),
        Dialect::CloudFormation => cloudformation(text)?,
    };
    if res.is_empty() {
        return invalid("no resource declarations were found in the source");
    }
    let classes: Vec<Class> = res.iter().map(|r| classify(&r.rtype)).collect();
    // Display names: the plain name, or `type.name` where two resources share it.
    let mut count: HashMap<&str, usize> = HashMap::new();
    for r in &res {
        *count.entry(r.name.as_str()).or_default() += 1;
    }
    let display = |r: &Res| {
        if count[r.name.as_str()] > 1 {
            r.id.clone()
        } else {
            r.name.clone()
        }
    };

    let refs = |i: usize| -> Vec<usize> {
        (0..res.len())
            .filter(|&j| j != i && mentions(&res[i].body, &res[j].id))
            .collect()
    };
    let zone_of = |i: usize| -> Option<usize> {
        let direct = refs(i);
        direct
            .iter()
            .copied()
            .find(|&j| matches!(classes[j], Class::Zone))
            .or_else(|| {
                direct
                    .iter()
                    .copied()
                    .filter(|&j| matches!(classes[j], Class::Alias))
                    .find_map(|a| {
                        refs(a)
                            .into_iter()
                            .find(|&k| matches!(classes[k], Class::Zone))
                    })
            })
    };

    let mut proposal = Proposal::default();
    let mut skipped: Vec<String> = Vec::new();
    for (i, r) in res.iter().enumerate() {
        match &classes[i] {
            Class::Zone => proposal.zones.push(ZoneIn {
                name: display(r),
                kind: ZoneKind::Internal,
                trust_level: 2,
                description: Some(format!("From {}", r.rtype)),
            }),
            Class::Alias => {}
            Class::Skip => {
                if !skipped.contains(&r.rtype) {
                    skipped.push(r.rtype.clone());
                }
            }
            Class::Comp(t, public) => proposal.components.push(ComponentIn {
                name: display(r),
                component_type: *t,
                description: None,
                technology: Some(r.rtype.clone()),
                internet_facing: *public,
                zone: zone_of(i).map(|z| display(&res[z])),
                services: vec![],
            }),
        }
    }
    for (i, r) in res.iter().enumerate() {
        if !matches!(classes[i], Class::Comp(..)) {
            continue;
        }
        for j in refs(i) {
            if matches!(classes[j], Class::Comp(..)) {
                proposal.flows.push(FlowIn::new(
                    display(r),
                    display(&res[j]),
                    FlowRelationship::DependsOn,
                ));
            }
        }
    }
    let mut warnings = Vec::new();
    read_rules(
        &res,
        &classes,
        &refs,
        &display,
        &mut proposal,
        &mut warnings,
    );
    warnings.insert(0,
        "Read from infrastructure code: the references are dependencies, not data flows. Review the flows, zones and trust levels.".to_owned(),
    );
    if !skipped.is_empty() {
        let shown: Vec<_> = skipped.iter().take(5).cloned().collect();
        warnings.push(format!(
            "{} resource types are not architecture and were skipped, for example {}.",
            skipped.len(),
            shown.join(", ")
        ));
    }
    Ok(Parsed { proposal, warnings })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(p: &Parsed) -> Vec<(&str, &str)> {
        p.proposal
            .components
            .iter()
            .map(|c| (c.name.as_str(), c.component_type.as_str()))
            .collect()
    }

    #[test]
    fn terraform_resources_become_components_zones_and_dependency_flows() {
        let tf = r#"
resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}
resource "aws_subnet" "a" {
  vpc_id = aws_vpc.main.id
}
resource "aws_security_group" "web" {
  vpc_id = aws_vpc.main.id
}
resource "aws_db_instance" "db" {
  engine = "postgres"
  subnet = aws_subnet.a.id
}
resource "aws_instance" "app" {
  subnet_id = aws_subnet.a.id
  db = aws_db_instance.db.address
}
resource "aws_lb" "front" { 
  targets = [aws_instance.app.id]
}
"#;
        let p = parse(Dialect::Terraform, tf).unwrap();
        assert_eq!(p.proposal.zones.len(), 1);
        assert_eq!(
            names(&p),
            vec![
                ("db", "relational-database"),
                ("app", "service"),
                ("front", "api-gateway")
            ]
        );
        assert_eq!(p.proposal.components[1].zone.as_deref(), Some("main"));
        assert!(p.proposal.components[2].internet_facing);
        assert!(p
            .proposal
            .flows
            .iter()
            .any(|f| f.source == "app" && f.target == "db"));
        assert!(p
            .proposal
            .flows
            .iter()
            .any(|f| f.source == "front" && f.target == "app"));
        assert!(p.warnings.iter().any(|w| w.contains("aws_security_group")));
    }

    #[test]
    fn cloudformation_json_and_yaml_read_the_same_way() {
        let json = r#"{"Resources":{"Bucket":{"Type":"AWS::S3::Bucket"},"Fn":{"Type":"AWS::Lambda::Function","Properties":{"Env":{"B":{"Ref":"Bucket"}}}}}}"#;
        let yaml = "Resources:\n  Bucket:\n    Type: AWS::S3::Bucket\n  Fn:\n    Type: AWS::Lambda::Function\n    Properties:\n      Env:\n        B: !Ref Bucket\n";
        for src in [json, yaml] {
            let p = parse(Dialect::CloudFormation, src).unwrap();
            assert_eq!(p.proposal.components.len(), 2, "{src}");
            assert!(
                p.proposal
                    .flows
                    .iter()
                    .any(|f| f.source == "Fn" && f.target == "Bucket"),
                "{src}"
            );
        }
        assert!(parse(
            Dialect::CloudFormation,
            "Parameters:\n  A:\n    Type: String\n"
        )
        .is_err());
    }

    #[test]
    fn bicep_resources_are_read_by_symbolic_name() {
        let b = "param x string\nresource st 'Microsoft.Storage/storageAccounts@2023-01-01' = {\n  name: 'a'\n}\nresource web 'Microsoft.Web/sites@2022-03-01' = {\n  name: 'w'\n  properties: {\n    store: st.id\n  }\n}\n";
        let p = parse(Dialect::Bicep, b).unwrap();
        assert_eq!(
            names(&p),
            vec![("st", "object-storage"), ("web", "service")]
        );
        assert_eq!(p.proposal.flows.len(), 1);
    }

    #[test]
    fn a_source_without_resources_is_refused() {
        assert!(parse(Dialect::Terraform, "variable \"x\" {}\n").is_err());
        assert!(parse(Dialect::Bicep, "param a string\n").is_err());
    }

    #[test]
    fn terraform_rules_and_listeners_give_services_and_flow_protocols() {
        let tf = r#"
resource "aws_security_group" "app_sg" {
  ingress {
    from_port = 8443
    to_port = 8443
    protocol = "tcp"
    security_groups = [aws_security_group.lb_sg.id]
  }
  egress {
    from_port = 5432
    to_port = 5432
  }
}
resource "aws_security_group" "lb_sg" {
  ingress {
    from_port = 443
    to_port = 443
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "app" {
  vpc_security_group_ids = [aws_security_group.app_sg.id]
}
resource "aws_lb" "front" {
  security_groups = [aws_security_group.lb_sg.id]
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.front.arn
  port = 443
  protocol = "HTTPS"
}
"#;
        let p = parse(Dialect::Terraform, tf).unwrap();
        let comp = |n: &str| p.proposal.components.iter().find(|c| c.name == n).unwrap();
        let app = comp("app");
        assert_eq!(app.services.len(), 1, "the outbound rule is not a service");
        assert_eq!(app.services[0].port, Some(8443));
        assert_eq!(app.services[0].exposure, Exposure::Internal);
        let front = comp("front");
        assert!(front.services.iter().any(|s| s.port == Some(443)
            && s.protocol.as_deref() == Some("https")
            && s.exposure == Exposure::Internet));
        assert_eq!(
            front
                .services
                .iter()
                .filter(|s| s.port == Some(443))
                .count(),
            1,
            "one service per name"
        );
        let flow = p
            .proposal
            .flows
            .iter()
            .find(|f| f.source == "front" && f.target == "app")
            .expect("the group rule gives a flow");
        assert_eq!(flow.port, Some(8443));
        assert!(p.warnings.iter().any(|w| w.contains("guesses")));
    }

    #[test]
    fn cloudformation_and_bicep_rules_give_services() {
        let cf = r#"{"Resources":{
  "WebSG":{"Type":"AWS::EC2::SecurityGroup","Properties":{"SecurityGroupIngress":[
    {"IpProtocol":"tcp","FromPort":22,"ToPort":22,"CidrIp":"0.0.0.0/0"}]}},
  "Web":{"Type":"AWS::EC2::Instance","Properties":{"SecurityGroupIds":[{"Ref":"WebSG"}]}}}}"#;
        let p = parse(Dialect::CloudFormation, cf).unwrap();
        let web = &p.proposal.components[0];
        assert_eq!(web.services[0].protocol.as_deref(), Some("ssh"));
        assert_eq!(web.services[0].exposure, Exposure::Internet);

        let bicep = r#"
resource nsg 'Microsoft.Network/networkSecurityGroups@2023-04-01' = {
  name: 'nsg'
  properties: {
    securityRules: [
      {
        name: 'web'
        properties: {
          access: 'Allow'
          direction: 'Inbound'
          destinationPortRange: '443'
          sourceAddressPrefix: '*'
        }
      }
      {
        name: 'blocked'
        properties: {
          access: 'Deny'
          direction: 'Inbound'
          destinationPortRange: '23'
          sourceAddressPrefix: '*'
        }
      }
    ]
  }
}
resource vm 'Microsoft.Compute/virtualMachines@2023-03-01' = {
  name: 'vm'
  properties: {
    nsg: nsg.id
  }
}
"#;
        let p = parse(Dialect::Bicep, bicep).unwrap();
        let vm = p
            .proposal
            .components
            .iter()
            .find(|c| c.name == "vm")
            .unwrap();
        assert_eq!(vm.services.len(), 1, "a deny rule is not a service");
        assert_eq!(vm.services[0].port, Some(443));
    }
}
