import { canonicalRequest, sha256Hex, signCanonicalRequest } from '../src/protocol/crypto';
import { parsePairAcceptResponse, parseRemoteScopes } from '../src/protocol/validation';
import type { PairingInvitation } from '../src/domain/types';

describe('remote mobile protocol boundary', () => {
  it('requires bounded, internally consistent scopes', () => {
    expect(() => parseRemoteScopes({ actions: ['approve'], run_ids: ['run-one'], workspace_ids: [], max_artifact_bytes: 1024 })).toThrow(/view_runs/);
    expect(() => parseRemoteScopes({ actions: ['view_runs'], run_ids: [], workspace_ids: [], max_artifact_bytes: 1024 })).toThrow(/exact run|declared workspace/);
    expect(parseRemoteScopes({ actions: ['view_runs', 'read_artifacts'], run_ids: ['run-one'], workspace_ids: [], max_artifact_bytes: 1024 })).toEqual({
      actions: ['view_runs', 'read_artifacts'],
      run_ids: ['run-one'],
      workspace_ids: [],
      max_artifact_bytes: 1024,
    });
  });

  it('binds signatures to method, path, body digest and replay fields', () => {
    const fields = { protocolVersion: 1, deviceId: 'device-one', secretGeneration: 1, sequence: 4, timestampMs: 10, nonce: 'nonce-value-123456' };
    const canonical = canonicalRequest(fields, 'post', '/v1/remote/runs/run-one/cancel', '{"reason":null}');
    expect(canonical.split('\n')).toEqual([
      '1',
      'POST',
      '/v1/remote/runs/run-one/cancel',
      'device-one',
      '1',
      '4',
      '10',
      'nonce-value-123456',
      sha256Hex('{"reason":null}'),
    ]);
    expect(signCanonicalRequest('s'.repeat(32), fields, 'POST', '/v1/remote/runs/run-one/cancel', '{"reason":null}')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('accepts only a server-confirmed subset of invitation capabilities', () => {
    const invitation = {
      protocol_version: 1,
      runner_id: 'runner-one',
      runner_url: 'https://node.example',
      server_certificate_pem: 'certificate',
      server_certificate_sha256: 'a'.repeat(64),
      pairing_id: 'pair-one',
      pairing_token: 't'.repeat(32),
      expires_at_ms: Date.now() + 60_000,
      grant: {
        scopes: { actions: ['view_runs'], run_ids: ['run-one'], workspace_ids: [], max_artifact_bytes: 1024 },
        capabilities: ['view_runs', 'view_sessions', 'chat'],
      },
    } satisfies PairingInvitation;
    const accepted = parsePairAcceptResponse({
      protocol_version: 1,
      runner_id: 'runner-one',
      device_id: 'device-one',
      secret_generation: 1,
      device_secret: 's'.repeat(32),
      scopes: invitation.grant.scopes,
      capabilities: ['view_runs', 'view_sessions'],
    }, invitation);
    expect(accepted.capabilities).toEqual(['view_runs', 'view_sessions']);
    expect(() => parsePairAcceptResponse({
      protocol_version: 1,
      runner_id: 'runner-one',
      device_id: 'device-one',
      secret_generation: 1,
      device_secret: 's'.repeat(32),
      scopes: invitation.grant.scopes,
      capabilities: ['view_runs', 'admin'],
    }, invitation)).toThrow(/identity|scope/);
  });
});
