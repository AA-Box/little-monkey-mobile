import { fromByteArray } from 'base64-js';
import type { PinnedHttpNative, PinnedHttpNativeRequest } from '../modules/pinned-http';
import type { NodeProfile } from '../src/domain/types';
import { bytesToUrlSafeBase64, certificateFingerprint, certificatePemFromDer, sha256Hex } from '../src/protocol/crypto';
import { CertificateMismatchError, FetchHttpClient, PinningUnavailableError } from '../src/protocol/http';
import { NativePinnedHttpClient } from '../src/protocol/nativeHttp';
import { acceptRemoteInvitation, RemoteNodeTransport } from '../src/protocol/remoteTransport';
import { PAIRING_CODE_PREFIX, parsePairingInvitation } from '../src/protocol/validation';
import { readRunEvents } from '../src/services/offlineReader';
import { OfflineCache } from '../src/storage/offlineCache';
import type { OfflineFiles } from '../src/storage/offlineFiles';

/** The node makes exactly this text from these fields; the desktop repository
 * tests the same pair in `daemon/remote/protocol.rs`. */
const FIXED_CODE =
  'littlemonkey://pair/eyJ2IjoxLCJyIjoicnVubmVyLWV4YW1wbGUiLCJ1IjoiaHR0cHM6Ly9ub2RlLmV4YW1wbG' +
  'U6ODQ0MyIsInAiOiJwYWlyLWV4YW1wbGUiLCJ0IjoiZXhhbXBsZS10b2tlbi0wMTIzNDU2Nzg5LTAxMjM0NTY3ODki' +
  'LCJmIjoiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYW' +
  'JhYiIsImUiOjE5MDAwMDAwMDAwMDB9';
const FIXED_FIELDS = {
  v: 1,
  r: 'runner-example',
  u: 'https://node.example:8443',
  p: 'pair-example',
  t: 'example-token-0123456789-0123456789',
  f: 'ab'.repeat(32),
  e: 1_900_000_000_000,
};
const BEFORE_EXPIRY = FIXED_FIELDS.e - 60_000;

const DER = new TextEncoder().encode('the certificate of the node');
const DER_BASE64 = fromByteArray(DER);
const PIN = sha256Hex(DER);

function code(change: Record<string, unknown> = {}): string {
  const fields = { ...FIXED_FIELDS, f: PIN, e: Date.now() + 60_000, ...change };
  return PAIRING_CODE_PREFIX + bytesToUrlSafeBase64(new TextEncoder().encode(JSON.stringify(fields)));
}

const SCOPES = { actions: ['view_runs'], run_ids: [], workspace_ids: ['home'], max_artifact_bytes: 1024 };

function invitationJson(change: Record<string, unknown> = {}): string {
  return JSON.stringify({
    protocol_version: 1,
    runner_id: FIXED_FIELDS.r,
    runner_url: FIXED_FIELDS.u,
    server_certificate_pem: certificatePemFromDer(DER_BASE64),
    server_certificate_sha256: PIN,
    pairing_id: FIXED_FIELDS.p,
    pairing_token: FIXED_FIELDS.t,
    expires_at_ms: Date.now() + 60_000,
    scopes: SCOPES,
    capabilities: ['view_runs', 'chat'],
    ...change,
  });
}

function acceptance(change: Record<string, unknown> = {}) {
  return {
    protocol_version: 1,
    runner_id: FIXED_FIELDS.r,
    device_id: 'device-one',
    secret_generation: 1,
    device_secret: 's'.repeat(43),
    scopes: SCOPES,
    capabilities: ['view_runs', 'chat'],
    ...change,
  };
}

/** Stands for the native module: ends the connection on another certificate,
 * and otherwise records what the node would have received. */
class FakeNative implements PinnedHttpNative {
  readonly received: PinnedHttpNativeRequest[] = [];
  constructor(
    private readonly status = 200,
    private readonly body: unknown = acceptance(),
    private readonly certificate = DER,
    private readonly checks = true,
  ) {}
  async request(request: PinnedHttpNativeRequest) {
    if (this.checks && sha256Hex(this.certificate) !== request.certificateSha256) {
      throw Object.assign(new Error('refused'), { code: 'ERR_CERTIFICATE_MISMATCH' });
    }
    this.received.push(request);
    return { status: this.status, body: JSON.stringify(this.body), certificate: fromByteArray(this.certificate) };
  }
}

function pair(text: string, native: PinnedHttpNative) {
  return acceptRemoteInvitation(text, 'Node', 'Phone', new NativePinnedHttpClient(native), false);
}

describe('the pairing code', () => {
  it('reads the text that the node makes', () => {
    expect(parsePairingInvitation(FIXED_CODE, BEFORE_EXPIRY)).toEqual({
      protocol_version: 1,
      runner_id: FIXED_FIELDS.r,
      runner_url: FIXED_FIELDS.u,
      server_certificate_pem: null,
      server_certificate_sha256: FIXED_FIELDS.f,
      pairing_id: FIXED_FIELDS.p,
      pairing_token: FIXED_FIELDS.t,
      expires_at_ms: FIXED_FIELDS.e,
      grant: null,
    });
  });

  it('may be pasted with the line breaks of a message or a terminal', () => {
    const broken = `  ${FIXED_CODE.replace(/(.{60})/g, '$1\r\n  ')}\n`;
    expect(parsePairingInvitation(broken, BEFORE_EXPIRY)).toEqual(parsePairingInvitation(FIXED_CODE, BEFORE_EXPIRY));
  });

  it('is refused once it has expired, or when it would last too long', () => {
    expect(() => parsePairingInvitation(FIXED_CODE, FIXED_FIELDS.e)).toThrow(/expired/);
    expect(() => parsePairingInvitation(FIXED_CODE, FIXED_FIELDS.e - 2 * 60 * 60 * 1000)).toThrow(/short-lived/);
  });

  it('is refused when it is cut off, changed, or has other fields', () => {
    expect(() => parsePairingInvitation(FIXED_CODE.slice(0, -9), BEFORE_EXPIRY)).toThrow(/damaged/);
    expect(() => parsePairingInvitation(`${FIXED_CODE}!`, BEFORE_EXPIRY)).toThrow(/damaged/);
    expect(() => parsePairingInvitation(PAIRING_CODE_PREFIX)).toThrow(/damaged/);
    expect(() => parsePairingInvitation(PAIRING_CODE_PREFIX + 'A'.repeat(9_000))).toThrow(/damaged/);
    expect(() => parsePairingInvitation(code({ extra: true }))).toThrow(/fields/);
    expect(() => parsePairingInvitation(code({ t: undefined }))).toThrow(/fields/);
    expect(() => parsePairingInvitation(code({ t: 'short' }))).toThrow(/token/);
    expect(() => parsePairingInvitation(code({ f: 'ab' }))).toThrow(/SHA-256/);
    expect(() => parsePairingInvitation(code({ e: 'soon' }))).toThrow(/expires_at_ms/);
    expect(() => parsePairingInvitation('https://elsewhere.example')).toThrow(/neither/);
  });

  it('accepts every handle that the node can make', () => {
    for (const p of ['pair-abc_', 'pair-abc-', 'pair--abc']) {
      expect(parsePairingInvitation(code({ p })).pairing_id).toBe(p);
      expect(parsePairingInvitation(invitationJson({ pairing_id: p })).pairing_id).toBe(p);
    }
    expect(() => parsePairingInvitation(code({ p: 'pair/abc' }))).toThrow(/pairing_id/);
  });

  it('names an unknown version instead of guessing its fields', () => {
    expect(() => parsePairingInvitation(code({ v: 3, token: 'x' }))).toThrow(/version 3/);
    expect(() => parsePairingInvitation(invitationJson({ protocol_version: 3 }))).toThrow(/version 3/);
  });

  it('leads only to an HTTPS host', () => {
    for (const u of ['http://node.example', 'https://', 'https://me@node.example', 'https://node.example/x', 'https://node.example?x', 'https://a b']) {
      expect(() => parsePairingInvitation(code({ u }))).toThrow(/HTTPS/);
      expect(() => parsePairingInvitation(invitationJson({ runner_url: u }))).toThrow(/HTTPS/);
    }
    expect(parsePairingInvitation(code({ u: 'https://[fd00::1]:8443/' })).runner_url).toBe('https://[fd00::1]:8443');
  });

  it('may still be the whole invitation, whose certificate must match its digest', () => {
    const invitation = parsePairingInvitation(invitationJson());
    expect(invitation.server_certificate_sha256).toBe(PIN);
    expect(invitation.grant).toEqual({ scopes: SCOPES, capabilities: ['view_runs', 'chat'] });
    expect(() => parsePairingInvitation(invitationJson({ server_certificate_sha256: 'ab'.repeat(32) }))).toThrow(/do not match/);
  });

  it('leaves out what a newer node grants and this app does not know', () => {
    const scopes = { ...SCOPES, actions: ['view_runs', 'pause'] };
    const invitation = parsePairingInvitation(invitationJson({ scopes, capabilities: ['view_runs', 'pause', 'chat'] }));
    expect(invitation.grant?.scopes.actions).toEqual(['view_runs']);
    expect(invitation.grant?.capabilities).toEqual(['view_runs', 'chat']);
  });
});

describe('pairing with a code', () => {
  it('sends the token to the pinned node only, and keeps the certificate that answered', async () => {
    const native = new FakeNative();
    const { profile } = await pair(code(), native);
    expect(native.received).toHaveLength(1);
    expect(native.received[0]).toMatchObject({
      method: 'POST',
      url: 'https://node.example:8443/v1/remote/pairings/accept',
      certificateSha256: PIN,
    });
    expect(JSON.parse(native.received[0]!.body!)).toMatchObject({ pairing_id: FIXED_FIELDS.p, pairing_token: FIXED_FIELDS.t });
    expect(profile).toMatchObject({ deviceId: 'device-one', certificateSha256: PIN, capabilities: ['view_runs', 'chat'] });
    expect(certificateFingerprint(profile.certificatePem)).toBe(PIN);
  });

  it('gives the same pairing as the whole invitation', async () => {
    const short = await pair(code(), new FakeNative());
    const full = await pair(invitationJson(), new FakeNative());
    expect({ ...short.profile, pairedAtMs: 0 }).toEqual({ ...full.profile, pairedAtMs: 0 });
  });

  it('sends nothing when another certificate answers', async () => {
    const native = new FakeNative(200, acceptance(), new TextEncoder().encode('somebody else'));
    await expect(pair(code(), native)).rejects.toBeInstanceOf(CertificateMismatchError);
    expect(native.received).toHaveLength(0);
  });

  it('does not rely on the native side alone for the comparison', async () => {
    const careless = new FakeNative(200, acceptance(), new TextEncoder().encode('somebody else'), false);
    await expect(pair(code(), careless)).rejects.toBeInstanceOf(CertificateMismatchError);
  });

  it('shows the reason of a failed connection without the words of the native bridge', async () => {
    const native: PinnedHttpNative = {
      request: () => Promise.reject(new Error("Call to function 'request' has been rejected.\n→ Caused by: Connection refused")),
    };
    await expect(pair(code(), native)).rejects.toThrow(/^Connection refused$/);
  });

  it('sends nothing for an expired code', async () => {
    const native = new FakeNative();
    await expect(pair(code({ e: Date.now() - 1 }), native)).rejects.toThrow(/expired/);
    expect(native.received).toHaveLength(0);
  });

  it('shows why the node refuses a used code', async () => {
    const native = new FakeNative(403, { message: 'Pairing invitation was already consumed' });
    await expect(pair(code(), native)).rejects.toThrow('Pairing invitation was already consumed');
  });

  it('refuses another node, and more than a whole invitation granted', async () => {
    await expect(pair(code(), new FakeNative(200, acceptance({ runner_id: 'runner-other' })))).rejects.toThrow(/identity/);
    const more = acceptance({ capabilities: ['view_runs', 'chat', 'admin'] });
    await expect(pair(invitationJson(), new FakeNative(200, more))).rejects.toThrow(/granted scope/);
  });

  it('names the device to remove when the answer cannot be used', async () => {
    const native = new FakeNative(200, acceptance({ device_secret: 'short' }));
    await expect(pair(code(), native)).rejects.toThrow(/remove device-one on the node/);
  });

  it('does not connect from a build that cannot pin', async () => {
    await expect(acceptRemoteInvitation(code(), 'Node', 'Phone', new FetchHttpClient(), false))
      .rejects.toBeInstanceOf(PinningUnavailableError);
  });
});

describe('a node whose certificate changed', () => {
  it('is reported at once, not retried and not hidden behind a saved copy', async () => {
    const { profile } = await pair(code(), new FakeNative());
    let attempts = 0;
    const other: PinnedHttpNative = {
      async request() {
        attempts += 1;
        throw Object.assign(new Error('refused'), { code: 'ERR_CERTIFICATE_MISMATCH' });
      },
    };
    const transport = new RemoteNodeTransport(
      { ...profile, capabilities: ['view_events'] } satisfies NodeProfile,
      's'.repeat(43),
      new NativePinnedHttpClient(other),
    );
    const files = new Map<string, string>();
    const memory: OfflineFiles = {
      read: async (name) => files.get(name) ?? null,
      write: async (name, text) => { files.set(name, text); },
      remove: async (name) => { files.delete(name); },
      list: async () => [...files.keys()],
      clear: async () => files.clear(),
    };
    const cache = new OfflineCache(memory);
    await cache.open('device-one');
    await cache.keepEvents('run-one', [{ runId: 'run-one', sequence: 1, occurredAtMs: 5, type: 'started', payload: {} }], 5);
    await expect(readRunEvents(transport, cache, 'run-one')).rejects.toBeInstanceOf(CertificateMismatchError);
    expect(attempts).toBe(1);
    await expect(transport.checkHealth()).rejects.toBeInstanceOf(CertificateMismatchError);
  });
});
