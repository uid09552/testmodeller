//! Infrastructure-as-code sources for the architecture import (ADR 0059): Terraform (HCL resource blocks),
//! CloudFormation (JSON or YAML) and Bicep. Pure and conservative: only resource *declarations* and which other
//! resources a block names are read. Nothing is evaluated, no module, file or URL is followed, and anything that is not
//! architecture (security groups, policies, listeners, …) is skipped with one warning. Components are *proposals*:
//! the person reviews them before anything is saved (rule 8).

use std::collections::HashMap;

use tm_domain::threat::{ArchComponentType as T, FlowRelationship, ZoneKind};

use crate::arch_import::{invalid, ComponentIn, FlowIn, ParseError, Parsed, Proposal, ZoneIn};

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
                    body: r.to_string(),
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
            }),
        }
    }
    for (i, r) in res.iter().enumerate() {
        if !matches!(classes[i], Class::Comp(..)) {
            continue;
        }
        for j in refs(i) {
            if matches!(classes[j], Class::Comp(..)) {
                proposal.flows.push(FlowIn {
                    source: display(r),
                    target: display(&res[j]),
                    relationship: FlowRelationship::DependsOn,
                    label: None,
                    protocol: None,
                });
            }
        }
    }
    let mut warnings = vec![
        "Read from infrastructure code: the references are dependencies, not data flows. Review the flows, zones and trust levels.".to_owned(),
    ];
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
}
