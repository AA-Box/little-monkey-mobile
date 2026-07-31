import {
  PairAcceptResponse,
  PairingInvitation,
  DeviceCapability,
  REMOTE_PROTOCOL_VERSION,
  RemoteScopes,
} from '../domain/types';
import { certificateFingerprint } from './crypto';

const SHA256_PATTERN = /^[a-fA-F0-9]{64}$/;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,254}[a-zA-Z0-9]$|^[a-zA-Z0-9]$/;
const LEGACY_ACTIONS = new Set([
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

function id(value: unknown, label: string): string {
  const parsed = string(value, label);
  if (!ID_PATTERN.test(parsed)) {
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

function parseDeviceCapabilities(
  value: unknown,
  legacyActions: RemoteScopes['actions'],
  label: string,
): DeviceCapability[] {
  if (value === undefined) return [...legacyActions];
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  const result = value.map((entry, index) => {
    if (typeof entry !== 'string' || !DEVICE_CAPABILITIES.has(entry as DeviceCapability)) {
      throw new Error(`Unsupported device capability at ${label}[${index}]: ${String(entry)}`);
    }
    return entry as DeviceCapability;
  });
  for (const action of legacyActions) {
    if (!result.includes(action)) {
      throw new Error(`${label} must include granted legacy action ${action}.`);
    }
  }
  return [...new Set(result)];
}

export function parseRemoteScopes(value: unknown): RemoteScopes {
  const source = object(value, 'Pairing scopes');
  if (!Array.isArray(source.actions) || source.actions.length === 0) {
    throw new Error('Pairing scopes require at least one action.');
  }
  const actions = source.actions.map((action) => {
    if (typeof action !== 'string' || !LEGACY_ACTIONS.has(action)) {
      throw new Error(`Unsupported remote action: ${String(action)}`);
    }
    return action as RemoteScopes['actions'][number];
  });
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

export function parsePairingInvitation(raw: string | unknown, nowMs = Date.now()): PairingInvitation {
  let decoded: unknown = raw;
  if (typeof raw === 'string') {
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw new Error('Pairing code must contain valid invitation JSON.');
    }
  }
  const source = object(decoded, 'Pairing invitation');
  const scopes = parseRemoteScopes(source.scopes);
  const invitation: PairingInvitation = {
    protocol_version: number(source.protocol_version, 'protocol_version'),
    runner_id: id(source.runner_id, 'runner_id'),
    runner_url: string(source.runner_url, 'runner_url').replace(/\/$/, ''),
    server_certificate_pem: string(source.server_certificate_pem, 'server_certificate_pem'),
    server_certificate_sha256: string(
      source.server_certificate_sha256,
      'server_certificate_sha256',
    ).toLowerCase(),
    pairing_id: id(source.pairing_id, 'pairing_id'),
    pairing_token: string(source.pairing_token, 'pairing_token'),
    expires_at_ms: number(source.expires_at_ms, 'expires_at_ms'),
    scopes,
    capabilities: parseDeviceCapabilities(source.capabilities, scopes.actions, 'capabilities'),
  };
  if (invitation.protocol_version !== REMOTE_PROTOCOL_VERSION) {
    throw new Error(`Unsupported protocol version ${invitation.protocol_version}.`);
  }
  if (!invitation.runner_url.startsWith('https://')) {
    throw new Error('Remote endpoint must use HTTPS.');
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
  if (certificateFingerprint(invitation.server_certificate_pem) !== invitation.server_certificate_sha256) {
    throw new Error('Certificate contents do not match the pinned identity.');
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
  const scopes = parseRemoteScopes(source.scopes);
  const response: PairAcceptResponse = {
    protocol_version: number(source.protocol_version, 'protocol_version'),
    runner_id: id(source.runner_id, 'runner_id'),
    device_id: id(source.device_id, 'device_id'),
    secret_generation: number(source.secret_generation, 'secret_generation'),
    device_secret: string(source.device_secret, 'device_secret'),
    scopes,
    capabilities: parseDeviceCapabilities(source.capabilities, scopes.actions, 'capabilities'),
  };
  if (
    response.protocol_version !== REMOTE_PROTOCOL_VERSION ||
    response.runner_id !== invitation.runner_id ||
    !isSubset(response.scopes, invitation.scopes) ||
    !response.capabilities.every((capability) => invitation.capabilities.includes(capability))
  ) {
    throw new Error('Pairing response attempted to change runner identity or granted scope.');
  }
  if (response.device_secret.length < 32 || response.device_secret.length > 512) {
    throw new Error('Pairing response returned an invalid device secret.');
  }
  return response;
}
