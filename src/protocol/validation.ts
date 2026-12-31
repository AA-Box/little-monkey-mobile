import {
  PairAcceptResponse,
  PairingGrant,
  PairingInvitation,
  DeviceCapability,
  REMOTE_PROTOCOL_VERSIONS,
  RemoteScopes,
} from '../domain/types';
import { certificateFingerprint, urlSafeBase64ToBytes } from './crypto';

/** Starts the short code. The same text is in the QR code and in the field to
 * copy from; the node defines it in `daemon/remote/protocol.rs`. */
export const PAIRING_CODE_PREFIX = 'littlemonkey://pair/';
const MAX_PAIRING_CODE_LENGTH = 8 * 1024;
const PAIRING_CODE_FIELDS = ['v', 'r', 'u', 'p', 't', 'f', 'e'];
/** An HTTPS origin: no user name, path, query or fragment. */
const HTTPS_ORIGIN = /^https:\/\/[^\s/?#@\\]+$/;

const SHA256_PATTERN = /^[a-fA-F0-9]{64}$/;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,254}[a-zA-Z0-9]$|^[a-zA-Z0-9]$/;
/** What the node allows in a pairing handle: it may also begin or end with a
 * sign, as about one in 32 does. */
const PAIRING_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,256}$/;
const LEGACY_ACTIONS = new Set<RemoteScopes['actions'][number]>([
  'view_runs',
  'view_events',
  'read_artifacts',
  'approve',
  'cancel',
  'kill',
]);
const DEVICE_CAPABILITIES = new Set<DeviceCapability>([
  'view_runs',
  'view_events',
  'read_artifacts',
  'approve',
  'cancel',
  'kill',
  'view_sessions',
  'chat',
  'view_tasks',
  'run_workflows',
  'capture',
  'admin',
]);

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value;
}

function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
  return value;
}

function id(value: unknown, label: string, pattern = ID_PATTERN): string {
  const parsed = string(value, label);
  if (!pattern.test(parsed)) {
    throw new Error(`${label} is not a valid remote identifier.`);
  }
  return parsed;
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`);
  }
  return value.map((item, index) => id(item, `${label}[${index}]`));
}

/** The entries that this app has a use for. A node can grant more, such as
 * pausing a run or using the camera; the app never uses what it leaves out. */
function known<T extends string>(value: unknown, supported: ReadonlySet<T>, label: string): T[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value.filter((entry, index): entry is T => {
    if (typeof entry !== 'string') throw new Error(`${label}[${index}] must be a string.`);
    return supported.has(entry as T);
  });
}

function parseDeviceCapabilities(
  value: unknown,
  legacyActions: RemoteScopes['actions'],
  label: string,
): DeviceCapability[] {
  if (value === undefined) return [...legacyActions];
  const result = known(value, DEVICE_CAPABILITIES, label);
  for (const action of legacyActions) {
    if (!result.includes(action)) {
      throw new Error(`${label} must include granted legacy action ${action}.`);
    }
  }
  return [...new Set(result)];
}

export function parseRemoteScopes(value: unknown): RemoteScopes {
  const source = object(value, 'Pairing scopes');
  const actions = known(source.actions, LEGACY_ACTIONS, 'scopes.actions');
  if (actions.length === 0) {
    throw new Error('Pairing scopes require at least one action that this app supports.');
  }
  const runIds = stringArray(source.run_ids ?? [], 'scopes.run_ids');
  const workspaceIds = stringArray(source.workspace_ids ?? [], 'scopes.workspace_ids');
  if (runIds.length === 0 && workspaceIds.length === 0) {
    throw new Error('Pairing must be limited to an exact run or declared workspace.');
  }
  if (actions.includes('approve') && !actions.includes('view_runs')) {
    throw new Error('Approval scope also requires view_runs.');
  }
  if (actions.includes('read_artifacts') && !actions.includes('view_runs')) {
    throw new Error('Artifact scope also requires view_runs.');
  }
  const maxArtifactBytes = number(
    source.max_artifact_bytes ?? 32 * 1024 * 1024,
    'scopes.max_artifact_bytes',
  );
  if (maxArtifactBytes === 0 || maxArtifactBytes > 32 * 1024 * 1024) {
    throw new Error('Artifact scope exceeds the 32 MiB protocol maximum.');
  }
  return {
    actions,
    run_ids: runIds,
    workspace_ids: workspaceIds,
    max_artifact_bytes: maxArtifactBytes,
  };
}

function parseShortCode(code: string): PairingInvitation {
  let decoded: unknown;
  try {
    if (code.length > MAX_PAIRING_CODE_LENGTH) throw new Error('too long');
    const bytes = urlSafeBase64ToBytes(code.slice(PAIRING_CODE_PREFIX.length));
    decoded = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('Pairing code is incomplete or damaged. Scan or copy it again.');
  }
  const source = object(decoded, 'Pairing code');
  // Before the fields, which another version may name differently.
  const version = supportedVersion(source.v, 'Pairing code version');
  if (
    Object.keys(source).length !== PAIRING_CODE_FIELDS.length ||
    !PAIRING_CODE_FIELDS.every((field) => field in source)
  ) {
    throw new Error('Pairing code does not have the fields of its version.');
  }
  return {
    protocol_version: version,
    runner_id: id(source.r, 'runner_id'),
    runner_url: string(source.u, 'runner_url').replace(/\/$/, ''),
    server_certificate_pem: null,
    server_certificate_sha256: string(source.f, 'server_certificate_sha256').toLowerCase(),
    pairing_id: id(source.p, 'pairing_id', PAIRING_ID_PATTERN),
    pairing_token: string(source.t, 'pairing_token'),
    expires_at_ms: number(source.e, 'expires_at_ms'),
    grant: null,
  };
}

function parseFullInvitation(raw: unknown): PairingInvitation {
  let decoded = raw;
  if (typeof raw === 'string') {
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw new Error(`This is neither a ${PAIRING_CODE_PREFIX}… code nor an invitation in JSON.`);
    }
  }
  const source = object(decoded, 'Pairing invitation');
  const version = supportedVersion(source.protocol_version, 'protocol_version');
  const pem = string(source.server_certificate_pem, 'server_certificate_pem');
  const fingerprint = string(source.server_certificate_sha256, 'server_certificate_sha256').toLowerCase();
  if (certificateFingerprint(pem) !== fingerprint) {
    throw new Error('Certificate contents do not match the pinned identity.');
  }
  return {
    protocol_version: version,
    runner_id: id(source.runner_id, 'runner_id'),
    runner_url: string(source.runner_url, 'runner_url').replace(/\/$/, ''),
    server_certificate_pem: pem,
    server_certificate_sha256: fingerprint,
    pairing_id: id(source.pairing_id, 'pairing_id', PAIRING_ID_PATTERN),
    pairing_token: string(source.pairing_token, 'pairing_token'),
    expires_at_ms: number(source.expires_at_ms, 'expires_at_ms'),
    grant: parseGrant(source),
  };
}

function supportedVersion(value: unknown, label: string): number {
  const version = number(value, label);
  if (!REMOTE_PROTOCOL_VERSIONS.includes(version)) {
    throw new Error(`Unsupported protocol version ${version}. Update this app and Little Monkey on the computer.`);
  }
  return version;
}

function parseGrant(source: Record<string, unknown>): PairingGrant {
  const scopes = parseRemoteScopes(source.scopes);
  return {
    scopes,
    capabilities: parseDeviceCapabilities(source.capabilities, scopes.actions, 'capabilities'),
  };
}

/** Reads what was scanned or pasted: the short code or the whole invitation. */
export function parsePairingInvitation(raw: string | unknown, nowMs = Date.now()): PairingInvitation {
  // A message or a terminal may have broken the short code into lines.
  const code = typeof raw === 'string' ? raw.replace(/\s/g, '') : '';
  const invitation = code.startsWith(PAIRING_CODE_PREFIX) ? parseShortCode(code) : parseFullInvitation(raw);
  if (!HTTPS_ORIGIN.test(invitation.runner_url)) {
    throw new Error('Remote endpoint must use HTTPS and name only a host and a port.');
  }
  if (!SHA256_PATTERN.test(invitation.server_certificate_sha256)) {
    throw new Error('Pinned identity must be a SHA-256 hex digest.');
  }
  if (invitation.pairing_token.length < 32 || invitation.pairing_token.length > 512) {
    throw new Error('Pairing token has an invalid length.');
  }
  if (invitation.expires_at_ms <= nowMs) {
    throw new Error('Pairing invitation has expired.');
  }
  if (invitation.expires_at_ms - nowMs > 60 * 60 * 1000) {
    throw new Error('Pairing invitation is not short-lived (maximum one hour).');
  }
  return invitation;
}

function isSubset(child: RemoteScopes, parent: RemoteScopes): boolean {
  return (
    child.actions.every((value) => parent.actions.includes(value)) &&
    child.run_ids.every((value) => parent.run_ids.includes(value)) &&
    child.workspace_ids.every((value) => parent.workspace_ids.includes(value)) &&
    child.max_artifact_bytes <= parent.max_artifact_bytes
  );
}

export function parsePairAcceptResponse(
  raw: unknown,
  invitation: PairingInvitation,
): PairAcceptResponse {
  const source = object(raw, 'Pairing response');
  const granted = parseGrant(source);
  const response: PairAcceptResponse = {
    protocol_version: number(source.protocol_version, 'protocol_version'),
    runner_id: id(source.runner_id, 'runner_id'),
    device_id: id(source.device_id, 'device_id'),
    secret_generation: number(source.secret_generation, 'secret_generation'),
    device_secret: string(source.device_secret, 'device_secret'),
    ...granted,
  };
  // A short code names no grant, so there is nothing to compare: the node that
  // proved the pinned certificate is the one that decides it.
  const { grant } = invitation;
  if (
    response.protocol_version !== invitation.protocol_version ||
    response.runner_id !== invitation.runner_id ||
    (grant &&
      (!isSubset(granted.scopes, grant.scopes) ||
        !granted.capabilities.every((capability) => grant.capabilities.includes(capability))))
  ) {
    throw new Error('Pairing response attempted to change runner identity or granted scope.');
  }
  if (response.device_secret.length < 32 || response.device_secret.length > 512) {
    throw new Error('Pairing response returned an invalid device secret.');
  }
  return response;
}
