export const REMOTE_PROTOCOL_VERSION = 1 as const;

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

export interface PairingInvitation {
  protocol_version: number;
  runner_id: string;
  runner_url: string;
  server_certificate_pem: string;
  server_certificate_sha256: string;
  pairing_id: string;
  pairing_token: string;
  expires_at_ms: number;
  scopes: RemoteScopes;
  /** Optional mobile-controller extension. Legacy nodes omit this and expose
   * only `scopes.actions`; an upgraded node must echo a subset when pairing. */
  capabilities: DeviceCapability[];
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
  alias: string;
  runnerId: string;
  runnerUrl: string;
  deviceId: string;
  certificateSha256: string;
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
  delivery: 'sent' | 'queued' | 'failed';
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
}
