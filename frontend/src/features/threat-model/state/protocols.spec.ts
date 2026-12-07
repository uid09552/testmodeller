import { Flow, Service } from '../../../core/api/threat-model-api';
import { adminCrossings, cleartextCrossings, protocolName, protocolPort, protocolRows, transportOf } from './protocols';

const flow = (protocol: string | null, encrypted: Flow['encrypted'], crosses: boolean): Flow =>
  ({ protocol, encrypted, crossing: { crosses, fromTrust: 0, toTrust: 3 } }) as Flow;

describe('protocols', () => {
  it('reads name and port from free text', () => {
    expect(protocolName(flow('HTTPS:443', 'unknown', false))).toBe('https');
    expect(protocolPort(flow('sql/1433', 'unknown', false))).toBe(1433);
    expect(protocolPort(flow('gRPC', 'unknown', false))).toBeNull();
  });

  it('judges the transport: the encrypted answer first, then the name', () => {
    expect(transportOf(flow('http', 'yes', false))).toBe('encrypted');
    expect(transportOf(flow('https', 'no', false))).toBe('cleartext');
    expect(transportOf(flow('mqtt', 'unknown', false))).toBe('cleartext');
    expect(transportOf(flow('SSH', 'unknown', false))).toBe('encrypted');
    expect(transportOf(flow('grpc', 'unknown', false))).toBe('cleartext');
    expect(transportOf(flow('grpc-tls', 'unknown', false))).toBe('encrypted');
    expect(transportOf(flow('mybus', 'unknown', false))).toBe('unknown');
  });

  it('prefers the structured port and reads a custom protocol from its text', () => {
    const f = { ...flow('custom', 'unknown', false), protocolText: 'MQTT:1883', port: 8883 } as Flow;
    expect(protocolPort(f)).toBe(8883);
    expect(protocolName(f)).toBe('mqtt');
    expect(transportOf(f)).toBe('cleartext');
  });

  it('counts crossings per protocol', () => {
    const fs = [flow('http', 'unknown', true), flow('HTTP', 'unknown', false), flow('ssh', 'unknown', true), flow(null, 'unknown', true)];
    const rows = protocolRows(fs);
    expect(rows[0]).toMatchObject({ protocol: 'HTTP', flows: 2, crossings: 1, cleartextCrossings: 1 });
    expect(rows.find(r => r.protocol === 'SSH')?.admin).toBe(true);
    expect(rows.some(r => r.protocol === 'Not documented')).toBe(true);
    expect(cleartextCrossings(fs)).toHaveLength(1);
    expect(adminCrossings(fs)).toHaveLength(1);
  });

  it('counts admin services that partners or the internet reach, per protocol', () => {
    const sv = (protocol: string, purpose: Service['purpose'], exposure: Service['exposure']) =>
      ({ protocol, purpose, exposure }) as Service;
    const rows = protocolRows([flow('ssh', 'unknown', false)], [
      sv('ssh', 'admin', 'internet'), sv('ssh', 'admin', 'internal'), sv('ssh', 'business', 'internet'), sv('mysql', 'debug', 'partner'),
    ]);
    expect(rows.find(r => r.protocol === 'SSH')?.adminExposed).toBe(1);
    expect(rows.find(r => r.protocol === 'MYSQL')).toMatchObject({ flows: 0, adminExposed: 1 });
    expect(protocolRows([flow('ssh', 'unknown', false)])[0].adminExposed).toBeNull();
  });
});
