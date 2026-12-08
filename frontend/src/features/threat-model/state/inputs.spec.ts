import { Flow } from '../../../core/api/threat-model-api';
import { flowInput } from './inputs';

describe('flowInput', () => {
  it('keeps the protocol details, so a save from the diagram or a quick edit does not erase them', () => {
    const f = {
      id: 'f1', version: 3, sourceId: 'a', targetId: 'b', relationship: 'calls', label: null,
      protocol: 'custom', protocolText: 'Legacy RPC', port: 8443, protocolVersion: 'TLS 1.2', targetServiceId: 's1',
      bidirectional: false, authentication: 'oauth2', encrypted: 'yes', assetIds: ['x'],
    } as unknown as Flow;
    expect(flowInput(f)).toMatchObject({
      protocol: 'custom', protocolText: 'Legacy RPC', port: 8443, protocolVersion: 'TLS 1.2', targetServiceId: 's1',
    });
  });
});
