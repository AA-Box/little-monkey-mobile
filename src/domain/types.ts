/** The versions of the node's remote protocol that this app speaks. Version 2
 * changed only how a node's desktop is controlled, which the app does not do.
 * A pairing keeps the version of its code: the node compares it in every
 * request, and it is part of what is signed. */
export const REMOTE_PROTOCOL_VERSIONS: readonly number[] = [1, 2];

export type LegacyRemoteAction =
  | 'view_runs'
  | 'view_events'
  | 'read_artifacts'
  | 'approve'
  | 'cancel'
  | 'kill';

export type DeviceCapability =
  | LegacyRemoteAction
  | 'view_sessions'
  | 'chat'
  | 'view_tasks'
  | 'run_workflows'
  | 'capture'
  | 'admin';

export const READ_ONLY_CAPABILITIES: readonly DeviceCapability[] = [
  'view_sessions',
  'view_tasks',
  'view_runs',
  'view_events',
  'read_artifacts',
] as const;

export const WRITE_CAPABILITIES: readonly DeviceCapability[] = [
  'chat',
  'approve',
  'cancel',
  'kill',
  'run_workflows',
  'capture',
  'admin',
] as const;

export interface RemoteScopes {
  actions: LegacyRemoteAction[];
  run_ids: string[];
  workspace_ids: string[];
  max_artifact_bytes: number;
}

export interface PairingGrant {
  scopes: RemoteScopes;
  /** Optional mobile-controller extension. Legacy nodes omit this and expose
   * only `scopes.actions`; an upgraded node must echo a subset when pairing. */
  capabilities: DeviceCapability[];
}

export interface PairingInvitation {
  protocol_version: number;
  runner_id: string;
  runner_url: string;
  /** Null in a short code, which names the certificate by its digest only. */
  server_certificate_pem: string | null;
  server_certificate_sha256: string;
  pairing_id: string;
  pairing_token: string;
  expires_at_ms: number;
  /** What the node offers. Null in a short code: the node says it over the
   * pinned connection when it accepts the pairing. */
  grant: PairingGrant | null;
}

export interface PairAcceptResponse {
  protocol_version: number;
  runner_id: string;
  device_id: string;
  secret_generation: number;
  device_secret: string;
  scopes: RemoteScopes;
  capabilities: DeviceCapability[];
}

export type ConnectionMode = 'demo' | 'remote';

export interface NodeProfile {
  mode: ConnectionMode;
  /** Absent in a pairing that was made when only version 1 existed. */
  protocolVersion?: number;
  alias: string;
  runnerId: string;
  runnerUrl: string;
  deviceId: string;
  certificateSha256: string;
  /** Empty when the node was paired by a short code without native pinning. */
  certificatePem: string;
  secretGeneration: number;
  capabilities: DeviceCapability[];
  scopes: RemoteScopes;
  nextSequence: number;
  pairedAtMs: number;
  lastSeenAtMs?: number;
  notificationPreference: 'off' | 'local' | 'push-ready';
  allowUnpinnedDevelopmentTransport: boolean;
}

export interface SessionSummary {
  id: string;
  title: string;
  modelLabel: string;
  updatedAtMs: number;
  unreadCount: number;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAtMs: number;
  /** `sending` and `failed` exist only on this phone. */
  delivery: 'sent' | 'sending' | 'queued' | 'failed';
  /** The node accepted this prompt and has not answered it yet. */
  awaitingReply?: boolean;
  /** Put together on this phone from the events of the run, because the node
   * has not put the answer into the chat. */
  fromRun?: boolean;
}

export interface RunSummary {
  runId: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting_approval'
    | 'paused'
    | 'cancelling'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'needs_reconciliation';
  kind: string;
  createdAtMs: number;
  updatedAtMs: number;
  workspaceId?: string;
  modelLabel?: string;
  pendingApprovalCount: number;
}

export interface RunEventSummary {
  runId: string;
  sequence: number;
  occurredAtMs: number;
  type: string;
  payload: Record<string, unknown>;
}

export interface RemoteArtifact {
  artifactId: string;
  runId: string;
  name: string;
  mediaType: string;
  contentSha256: string;
  sizeBytes: number;
  contentBase64: string;
}

export interface ApprovalRequest {
  requestId: string;
  runId: string;
  operationSha256: string;
  title: string;
  detail: string;
  /** The arguments of the tool, as the computer recorded them. */
  operation?: string;
  requestedAtMs: number;
  risk: 'low' | 'medium' | 'high';
  state: 'pending' | 'approved_once' | 'approved_run' | 'denied';
}

export type ApprovalDecision = 'allow_once' | 'allow_for_run' | 'deny';

export interface SavedWorkflow {
  id: string;
  name: string;
  summary: string;
  requiredCapabilities: DeviceCapability[];
  lastRunAtMs?: number;
}

export type CaptureKind = 'text' | 'image' | 'file' | 'voice';

export interface CaptureDraft {
  id: string;
  kind: CaptureKind;
  title: string;
  text?: string;
  localUri?: string;
  mimeType?: string;
  sizeBytes?: number;
  createdAtMs: number;
}

export type QueuePayload =
  | { kind: 'chat'; sessionId: string; text: string }
  | { kind: 'capture'; capture: CaptureDraft }
  | { kind: 'workflow'; workflowId: string };

export interface QueueItem {
  id: string;
  payload: QueuePayload;
  requiredCapability: DeviceCapability;
  createdAtMs: number;
  state: 'queued' | 'syncing' | 'failed';
  attempts: number;
  lastError?: string;
  /** Waits for the person to send it. Set on everything that was queued while
   * the node was away, so that a reconnect never runs it silently. */
  held?: boolean;
}

export interface SyncSnapshot {
  reachability: 'unknown' | 'offline' | 'online';
  state: 'idle' | 'syncing' | 'blocked' | 'error';
  lastSyncAtMs?: number;
  message: string;
}

export interface AuditReceipt {
  deviceId: string;
  capability: DeviceCapability;
  timestampMs: number;
  requestDigest: string;
  result: 'accepted' | 'denied' | 'queued' | 'failed';
  resultId?: string;
}

/** When the node last confirmed each list. A list whose own time is older than
 * `refreshedAtMs` failed to load in the last refresh and is therefore stale,
 * even while the node is reachable. */
export interface ListFreshness {
  refreshedAtMs?: number;
  runsAtMs?: number;
  approvalsAtMs?: number;
  sessionsAtMs?: number;
  workflowsAtMs?: number;
  messagesAtMs: Record<string, number>;
}

export type KeepResult = 'kept' | 'too_large' | 'credential' | 'unavailable';

/** Something read from the node, or the copy of it that this phone kept. */
export interface SavedCopy<T> {
  value: T;
  /** When the node returned it. */
  asOfMs: number;
  /** True when it came from this phone instead of the node. */
  stale: boolean;
  /** Whether it can be read again without the node. */
  offline: KeepResult;
}

export interface AppSnapshot {
  profile: NodeProfile | null;
  sessions: SessionSummary[];
  messages: Record<string, ChatMessage[]>;
  runs: RunSummary[];
  approvals: ApprovalRequest[];
  workflows: SavedWorkflow[];
  captures: CaptureDraft[];
  queue: QueueItem[];
  audit: AuditReceipt[];
  sync: SyncSnapshot;
  freshness: ListFreshness;
}
