import { Flow, Service } from '../../../core/api/threat-model-api';

/**
 * Protocols on data flows (issue #119). The protocol is free text on a flow, so it is read here, never stored:
 * a flow's transport is judged from its "encrypted in transit" answer first and from the protocol name second.
 */
export type Transport = 'encrypted' | 'cleartext' | 'unknown';

const ENCRYPTED = new Set([
  'http2', 'grpc-tls', 'wss', 'amqps', 'mqtts', 'kafka-tls', 'kafka-sasl', 'redis-tls', 'sftp', 'rdp', 'snmpv3',
  'smtp-starttls', 'syslog-tls', 'doh', 'winrm', 'graphql',
  'https', 'tls', 'ssl', 'mtls', 'ssh', 'sftp', 'scp', 'ftps', 'grpcs', 'wss', 'amqps', 'mqtts', 'ldaps', 'smtps',
  'imaps', 'pop3s', 'ipsec', 'wireguard', 'dtls', 'quic', 'https2', 'http3',
]);
const CLEARTEXT = new Set([
  'grpc', 'websocket', 'kafka', 'postgresql', 'mysql', 'tds', 'mongodb', 'snmpv2',
  'http', 'ftp', 'telnet', 'ws', 'mqtt', 'amqp', 'ldap', 'smtp', 'imap', 'pop3', 'snmp', 'tftp', 'rsh', 'vnc', 'syslog',
  'nfs', 'redis',
]);
/** Protocols that give administrative access to a host. */
const ADMIN = new Set(['ssh', 'rdp', 'telnet', 'vnc', 'winrm', 'rsh', 'snmp', 'snmpv2', 'snmpv3']);

/** The protocol name without port or version: "HTTPS:443" and "https 1.1" both give "https". */
export function protocolName(f: Pick<Flow, 'protocol' | 'protocolText'>): string {
  const p = ((f.protocol === 'custom' ? f.protocolText : f.protocol) ?? '').trim().toLowerCase();
  const m = /^[a-z][a-z0-9+-]*/.exec(p);
  return m ? m[0].replace(/\+tls$/, 's') : '';
}

/** A port written after the name ("https:443", "sql/1433"), or null. */
export function protocolPort(f: Pick<Flow, 'protocol' | 'protocolText' | 'port'>): number | null {
  if (f.port) return f.port;
  const m = /[:/\s](\d{1,5})\b/.exec(((f.protocol === 'custom' ? f.protocolText : f.protocol) ?? '').trim());
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 65535 ? n : null;
}

export function transportOf(f: Pick<Flow, 'protocol' | 'protocolText' | 'encrypted'>): Transport {
  if (f.encrypted === 'yes') return 'encrypted';
  if (f.encrypted === 'no') return 'cleartext';
  const n = protocolName(f);
  return ENCRYPTED.has(n) ? 'encrypted' : CLEARTEXT.has(n) ? 'cleartext' : 'unknown';
}

export function isAdminProtocol(f: Pick<Flow, 'protocol' | 'protocolText'>): boolean {
  return ADMIN.has(protocolName(f));
}

/** Text and icon for a transport: the state is never colour only. */
export const TRANSPORT_TEXT: Record<Transport, { icon: string; text: string }> = {
  encrypted: { icon: 'lock', text: 'Encrypted' },
  cleartext: { icon: 'lock_open', text: 'Cleartext' },
  unknown: { icon: 'help', text: 'Not documented' },
};

export interface ProtocolRow {
  protocol: string;
  flows: number;
  crossings: number;
  cleartextCrossings: number;
  admin: boolean;
  /** Admin or debug services of this protocol that partners or the internet can reach; null where services are not known (a baseline). */
  adminExposed: number | null;
}

/** One row per protocol in use, the ones with cleartext crossings first. */
export function protocolRows(flows: Flow[], services: Service[] | null = null): ProtocolRow[] {
  const by = new Map<string, ProtocolRow>();
  const blank = (key: string): ProtocolRow => ({
    protocol: key ? key.toUpperCase() : 'Not documented', flows: 0, crossings: 0, cleartextCrossings: 0, admin: false,
    adminExposed: services ? 0 : null,
  });
  for (const sv of services ?? []) {
    const key = protocolName(sv);
    const r = by.get(key) ?? blank(key);
    if ((sv.purpose === 'admin' || sv.purpose === 'debug') && (sv.exposure === 'internet' || sv.exposure === 'partner')) {
      r.adminExposed = (r.adminExposed ?? 0) + 1;
    }
    by.set(key, r);
  }
  for (const f of flows) {
    const key = protocolName(f) || '';
    const r = by.get(key) ?? blank(key);
    r.flows++;
    if (f.crossing.crosses) {
      r.crossings++;
      if (transportOf(f) === 'cleartext') r.cleartextCrossings++;
    }
    r.admin ||= isAdminProtocol(f);
    by.set(key, r);
  }
  return [...by.values()].sort((a, b) =>
    b.cleartextCrossings - a.cleartextCrossings || b.flows - a.flows || a.protocol.localeCompare(b.protocol));
}

export function cleartextCrossings(flows: Flow[]): Flow[] {
  return flows.filter(f => f.crossing.crosses && transportOf(f) === 'cleartext');
}

/** Flows with an administrative protocol that cross a trust boundary. */
export function adminCrossings(flows: Flow[]): Flow[] {
  return flows.filter(f => f.crossing.crosses && isAdminProtocol(f));
}
