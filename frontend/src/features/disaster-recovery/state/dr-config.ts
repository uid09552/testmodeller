import { ItemKind } from '../../../core/api/dr-api';

/** A form field of an item kind (docs/specification/openapi-dr.yaml → *Input). */
export interface Field {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'date' | 'ref' | 'refs' | 'bool' | 'steps';
  required?: boolean;
  max?: number;
  options?: Option[];
  /** For `ref`: the kind whose items it points at. */
  ref?: 'disruptions' | 'elements';
}

export interface Option {
  value: string;
  label: string;
}

/** What a generic item page shows and edits. */
export interface KindConfig {
  kind: ItemKind;
  title: string;
  singular: string;
  description: string;
  fields: Field[];
  /** Keys shown as table columns, after the name. */
  columns: string[];
}

/** `cyber_attack` → `Cyber attack`. */
export function humanize(value: string): string {
  const s = value.replaceAll('_', ' ').replaceAll('-', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const opts = (values: string[]): Option[] => values.map(v => ({ value: v, label: humanize(v) }));

export const PHASES = opts(['activation', 'recovery', 'reconstitution']);

export const KINDS: Record<string, KindConfig> = {
  elements: {
    kind: 'elements',
    title: 'Elements',
    singular: 'element',
    description: 'Parts of an IT service with their own recovery objectives.',
    columns: ['rtoMinutes', 'rpoMinutes'],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 200 },
      { key: 'description', label: 'Description', type: 'textarea', max: 4000 },
      { key: 'rtoMinutes', label: 'RTO (minutes)', type: 'number' },
      { key: 'rpoMinutes', label: 'RPO (minutes)', type: 'number' },
    ],
  },
  disruptions: {
    kind: 'disruptions',
    title: 'Disruptions',
    singular: 'disruption',
    description: 'Events that can take an IT service down, rated by likelihood and impact.',
    columns: ['category', 'likelihood', 'impact', 'risk', 'decision'],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 200 },
      { key: 'description', label: 'Description', type: 'textarea', max: 4000 },
      {
        key: 'category', label: 'Category', type: 'select', required: true,
        options: opts([
          'cyber_attack', 'hardware_failure', 'software_failure', 'data_loss', 'power_outage',
          'network_outage', 'natural_disaster', 'human_error', 'supplier_failure', 'pandemic',
          'other',
        ]),
      },
      {
        key: 'likelihood', label: 'Likelihood (1 rare – 4 frequent)', type: 'select',
        options: ['1', '2', '3', '4'].map(v => ({ value: v, label: v })),
      },
      {
        key: 'impact', label: 'Impact (1 minor – 4 severe)', type: 'select',
        options: ['1', '2', '3', '4'].map(v => ({ value: v, label: v })),
      },
      {
        key: 'decision', label: 'Decision', type: 'select',
        options: opts(['undecided', 'dr_required', 'high_availability', 'accepted', 'degraded']),
      },
    ],
  },
  runbooks: {
    kind: 'runbooks',
    title: 'Runbooks',
    singular: 'runbook',
    description: 'Ordered recovery steps. Reference secrets, never write them into a step.',
    columns: ['status', 'disruptionId', 'steps'],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 200 },
      { key: 'disruptionId', label: 'Disruption', type: 'ref', ref: 'disruptions' },
      { key: 'elementId', label: 'Element', type: 'ref', ref: 'elements' },
      { key: 'status', label: 'Status', type: 'select', options: opts(['draft', 'approved']) },
      { key: 'steps', label: 'Steps', type: 'steps' },
    ],
  },
  tests: {
    kind: 'tests',
    title: 'DR tests',
    singular: 'DR test',
    description: 'Planned and executed recovery exercises with measured RTO and RPO.',
    columns: ['testType', 'status', 'result', 'executedOn', 'measuredRtoMinutes'],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 200 },
      { key: 'disruptionId', label: 'Disruption', type: 'ref', ref: 'disruptions' },
      {
        key: 'testType', label: 'Type', type: 'select', required: true,
        options: opts(['tabletop', 'walkthrough', 'simulation', 'failover', 'full_interruption']),
      },
      { key: 'status', label: 'Status', type: 'select', options: opts(['planned', 'completed', 'cancelled']) },
      { key: 'plannedFor', label: 'Planned for', type: 'date' },
      { key: 'executedOn', label: 'Executed on', type: 'date' },
      { key: 'result', label: 'Result', type: 'select', options: opts(['passed', 'partial', 'failed']) },
      { key: 'measuredRtoMinutes', label: 'Measured RTO (minutes)', type: 'number' },
      { key: 'measuredRpoMinutes', label: 'Measured RPO (minutes)', type: 'number' },
      { key: 'notes', label: 'Notes', type: 'textarea', max: 4000 },
    ],
  },
  'action-items': {
    kind: 'action-items',
    title: 'Action items',
    singular: 'action item',
    description: 'Follow-ups from tests and recoveries, with an owner and a due date.',
    columns: ['owner', 'dueDate', 'priority', 'status'],
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, max: 200 },
      { key: 'description', label: 'Description', type: 'textarea', max: 4000 },
      { key: 'owner', label: 'Owner', type: 'text', max: 200 },
      { key: 'dueDate', label: 'Due date', type: 'date' },
      { key: 'priority', label: 'Priority', type: 'select', options: opts(['low', 'medium', 'high']) },
      { key: 'status', label: 'Status', type: 'select', options: opts(['open', 'in_progress', 'done']) },
    ],
  },
  dependencies: {
    kind: 'dependencies',
    title: 'Dependencies',
    singular: 'dependency',
    description: 'What an element cannot run without: other elements, platforms, suppliers.',
    columns: ['kind', 'targetElementId', 'targetName', 'criticality', 'dependencyRtoMinutes', 'hasOwnDrPlan'],
    fields: [
      { key: 'elementId', label: 'Element', type: 'ref', ref: 'elements', required: true },
      {
        key: 'kind', label: 'Kind', type: 'select', required: true,
        options: opts(['element', 'infrastructure', 'platform', 'external_service', 'supplier', 'personnel']),
      },
      { key: 'targetElementId', label: 'Depends on element', type: 'ref', ref: 'elements' },
      { key: 'targetName', label: 'or depends on (name)', type: 'text', max: 200 },
      { key: 'criticality', label: 'Criticality', type: 'select', options: opts(['critical', 'degradable', 'optional']) },
      { key: 'dependencyRtoMinutes', label: 'Its recovery time (minutes)', type: 'number' },
      { key: 'hasOwnDrPlan', label: 'Has its own DR plan', type: 'bool' },
      { key: 'notes', label: 'Notes', type: 'textarea', max: 4000 },
    ],
  },
  'business-impacts': {
    kind: 'business-impacts',
    title: 'Business impacts',
    singular: 'business impact',
    description: 'What an outage costs a business process, by kind of damage and duration.',
    columns: ['category', 'timeWindow', 'rating', 'dataCriticality', 'customerImpact'],
    fields: [
      { key: 'processName', label: 'Business process', type: 'text', required: true, max: 200 },
      { key: 'description', label: 'Description', type: 'textarea', max: 4000 },
      {
        key: 'category', label: 'Category', type: 'select', required: true,
        options: opts(['financial', 'operational', 'legal', 'reputation', 'safety', 'customer']),
      },
      {
        key: 'timeWindow', label: 'After an outage of', type: 'select', required: true,
        options: [['1h', '1 hour'], ['4h', '4 hours'], ['24h', '24 hours'], ['3d', '3 days'], ['1w', '1 week']]
          .map(([value, label]) => ({ value, label })),
      },
      {
        key: 'rating', label: 'Impact (1 minor – 4 severe)', type: 'select', required: true,
        options: ['1', '2', '3', '4'].map(v => ({ value: v, label: v })),
      },
      { key: 'dataCriticality', label: 'Data criticality', type: 'select', options: opts(['none', 'low', 'medium', 'high', 'critical']) },
      { key: 'customerImpact', label: 'Customer impact', type: 'select', options: opts(['none', 'low', 'medium', 'high', 'critical']) },
      { key: 'regulatory', label: 'Regulatory requirement', type: 'text', max: 1000 },
    ],
  },
  strategies: {
    kind: 'strategies',
    title: 'Strategies',
    singular: 'strategy',
    description: 'How disruptions are met, with the recovery time and data loss each achieves.',
    columns: ['strategyType', 'disruptionIds', 'estimatedRtoMinutes', 'estimatedRpoMinutes', 'implementation'],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 200 },
      { key: 'description', label: 'Description', type: 'textarea', max: 4000 },
      {
        key: 'strategyType', label: 'Type', type: 'select', required: true,
        options: opts(['backup_restore', 'replication', 'active_passive', 'active_active',
          'cross_region_failover', 'iac_rebuild', 'degraded_mode', 'manual_workaround']),
      },
      { key: 'disruptionIds', label: 'Covers disruptions', type: 'refs', ref: 'disruptions' },
      { key: 'elementId', label: 'Protects element', type: 'ref', ref: 'elements' },
      { key: 'estimatedRtoMinutes', label: 'Estimated RTO (minutes)', type: 'number' },
      { key: 'estimatedRpoMinutes', label: 'Estimated RPO (minutes)', type: 'number' },
      { key: 'implementation', label: 'Implementation', type: 'select', options: opts(['planned', 'in_progress', 'implemented']) },
      { key: 'lastTestedOn', label: 'Last tested on', type: 'date' },
    ],
  },
  roles: {
    kind: 'roles',
    title: 'Roles',
    singular: 'role',
    description: 'Who does what in a recovery, with a deputy. Give a contact reference, never a password.',
    columns: ['person', 'deputy', 'contact', 'escalationLevel'],
    fields: [
      { key: 'roleName', label: 'Role', type: 'text', required: true, max: 200 },
      { key: 'person', label: 'Person', type: 'text', max: 200 },
      { key: 'deputy', label: 'Deputy', type: 'text', max: 200 },
      { key: 'contact', label: 'Contact reference', type: 'text', max: 500 },
      {
        key: 'escalationLevel', label: 'Escalation level (1 first)', type: 'select',
        options: ['1', '2', '3', '4', '5'].map(v => ({ value: v, label: v })),
      },
    ],
  },
  'communication-rules': {
    kind: 'communication-rules',
    title: 'Communication rules',
    singular: 'communication rule',
    description: 'Who is told what, when and how during a recovery. This documents the rule; nothing is sent.',
    columns: ['trigger', 'audience', 'channel', 'responsibleRole', 'intervalMinutes'],
    fields: [
      {
        key: 'trigger', label: 'When', type: 'select', required: true,
        options: opts(['declaration', 'status_update', 'escalation', 'recovery_complete']),
      },
      {
        key: 'audience', label: 'Who is told', type: 'select', required: true,
        options: opts(['executives', 'customers', 'regulators', 'staff', 'suppliers', 'responders']),
      },
      {
        key: 'channel', label: 'Channel', type: 'select', required: true,
        options: opts(['email', 'chat', 'phone', 'pager', 'status_page']),
      },
      { key: 'responsibleRole', label: 'Sent by role', type: 'text', max: 200 },
      { key: 'intervalMinutes', label: 'Repeat every (minutes)', type: 'number' },
      { key: 'messageTemplate', label: 'Message', type: 'textarea', max: 4000 },
    ],
  },
};

/** The main text of an item: its `name`, or the `title` of an action item. */
export function itemName(data: Record<string, unknown>): string {
  return String(data['name'] ?? data['title'] ?? data['processName'] ?? data['roleName']
    ?? data['trigger'] ?? data['kind'] ?? '').replaceAll('_', ' ');
}

/** Risk score of a disruption: likelihood × impact. */
export function riskScore(data: Record<string, unknown>): number {
  return Number(data['likelihood'] ?? 2) * Number(data['impact'] ?? 2);
}

/** Builds the request body from form values: blanks are left out, numbers are numbers. */
export function toBody(fields: Field[], values: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) body[f.key] = Math.trunc(n);
    } else if (['likelihood', 'impact', 'rating', 'escalationLevel'].includes(f.key)) {
      body[f.key] = Number(v);
    } else if (f.type === 'bool') {
      body[f.key] = v === true || v === 'true';
    } else if (f.type === 'refs') {
      if (Array.isArray(v) && v.length) body[f.key] = v;
    } else if (f.type === 'steps') {
      body[f.key] = v;
    } else {
      body[f.key] = typeof v === 'string' ? v.trim() : v;
    }
  }
  return body;
}

/** Whether every required field has a value. */
export function missingRequired(fields: Field[], values: Record<string, unknown>): string[] {
  return fields
    .filter(f => f.required && String(values[f.key] ?? '').trim() === '')
    .map(f => f.label);
}

/**
 * Values that are filled in but wrong, by field key, each with what to do next: numbers must be
 * whole and not negative, and the RTO may not exceed the MTPD of the IT service.
 */
export function invalidValues(fields: Field[], values: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.type !== 'number' || v === undefined || v === null || String(v).trim() === '') continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      out[f.key] = `${f.label}: enter a whole number of minutes, 0 or more.`;
    }
  }
  const num = (k: string) => {
    const v = values[k];
    return v === undefined || v === null || String(v).trim() === '' ? NaN : Number(v);
  };
  if (!out['rtoMinutes'] && !out['mtpdMinutes'] && num('rtoMinutes') > num('mtpdMinutes')) {
    out['rtoMinutes'] = 'The RTO may not exceed the MTPD: lower the RTO or raise the MTPD.';
  }
  return out;
}

/** The state of a score as a pill variant; the number itself is always shown too. */
export function scoreVariant(score: number): 'success' | 'warning' | 'danger' {
  return score >= 80 ? 'success' : score >= 50 ? 'warning' : 'danger';
}

/** Form values of an item for editing: selects and flags work on text. */
export function toFormValues(fields: Field[], data: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = { ...data };
  for (const f of fields) {
    const v = values[f.key];
    if (f.type === 'select' && typeof v === 'number') values[f.key] = String(v);
    if (f.type === 'bool' && typeof v === 'boolean') values[f.key] = String(v);
  }
  return values;
}

/**
 * The disaster recovery fields of an IT service. Name and description are the project's and are
 * edited on the project (ADR 0033).
 */
export const SERVICE_FIELDS: Field[] = [
  { key: 'owner', label: 'Owner', type: 'text', max: 200 },
  {
    key: 'criticality', label: 'Criticality (tier 1 is the most critical)', type: 'select',
    options: ['tier1', 'tier2', 'tier3', 'tier4'].map(v => ({ value: v, label: humanize(v) })),
  },
  { key: 'mtpdMinutes', label: 'MTPD: longest tolerable outage (minutes)', type: 'number' },
  { key: 'rtoMinutes', label: 'RTO: recovery time objective (minutes)', type: 'number' },
  { key: 'rpoMinutes', label: 'RPO: recovery point objective (minutes)', type: 'number' },
];

/** What the assistant may propose in each stage of the guide (mirrors `tm_ai::dr::kinds_of_stage`). */
export const AI_KINDS: Record<string, string[]> = {
  service: ['profile'],
  bia: ['business-impacts'],
  elements: ['elements'],
  disruptions: ['disruptions'],
  strategies: ['strategies'],
  runbooks: ['runbooks'],
  people: ['roles', 'communication-rules'],
  validate: ['action-items'],
};

/** A proposal as lines for a card: the title, then each filled field with its label. */
export function summarize(kind: string, data: Record<string, unknown>): { title: string; lines: string[] } {
  const cfg = KINDS[kind];
  const lines: string[] = [];
  if (kind === 'profile') {
    for (const f of SERVICE_FIELDS) {
      const v = data[f.key];
      if (v === undefined || v === null || v === '' || f.key === 'owner') continue;
      const text = f.type === 'select' ? (f.options?.find(o => o.value === String(v))?.label ?? String(v)) : `${v} min`;
      lines.push(`${f.label.split(':')[0].split(' (')[0]}: ${text}`);
    }
    return { title: 'Objectives of the IT service', lines };
  }
  for (const f of cfg?.fields ?? []) {
    const v = data[f.key];
    if (v === undefined || v === null || v === '' || ['name', 'title', 'steps', 'processName', 'roleName'].includes(f.key)) continue;
    const text = f.type === 'select' ? (f.options?.find(o => o.value === String(v))?.label ?? humanize(String(v))) : String(v);
    lines.push(`${f.label}: ${text}`);
  }
  const steps = data['steps'];
  if (Array.isArray(steps)) {
    steps.forEach((s: { title?: string }, i) => lines.push(`${i + 1}. ${s.title ?? ''}`));
  }
  return { title: itemName(data) || cfg?.singular || kind, lines };
}
