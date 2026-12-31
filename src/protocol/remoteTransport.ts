import { getRandomBytes } from 'expo-crypto';
import { toByteArray } from 'base64-js';
import * as FileSystem from 'expo-file-system/legacy';
import {
  ApprovalDecision,
  ApprovalRequest,
  CaptureDraft,
  ChatMessage,
  NodeProfile,
  PairAcceptResponse,
  PairingInvitation,
  RemoteArtifact,
  RunEventSummary,
  RunSummary,
  SavedWorkflow,
  SessionSummary,
} from '../domain/types';
import { approvalRisk, proposedOperation } from '../services/chatRun';
import { withContext, withoutContext } from '../services/chatContext';
import { bytesToUrlSafeBase64, sha256Hex, signCanonicalRequest } from './crypto';
import { verifiedArtifactBytes } from './artifacts';
import { CertificateMismatchError, HttpResponse, PinnedHttpClient, PinningUnavailableError } from './http';
import {
  DeviceRevokedError,
  NodeTransport,
  NodeUnreachableError,
  PairingResult,
  RemoteFeatureUnavailableError,
} from './transport';
import { parsePairAcceptResponse, parsePairingInvitation } from './validation';

type JsonObject = Record<string, unknown>;

export class RemoteApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RemoteApiError';
  }
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function errorMessage(response: HttpResponse): string {
  const body = asObject(response.body);
  return typeof body.error === 'string'
    ? body.error
    : typeof body.message === 'string'
      ? body.message
      : `Remote node returned HTTP ${response.status}.`;
}

function remoteStatus(value: unknown): RunSummary['status'] {
  switch (value) {
    case 'queued':
    case 'running':
      return value;
    case 'waiting_approval':
    case 'waiting_for_permission':
    case 'waitingforpermission':
      return 'waiting_approval';
    case 'paused':
    case 'cancelling':
      return value;
    case 'completed':
    case 'succeeded':
      return 'completed';
    case 'failed':
    case 'cancelled':
      return value;
    case 'needs_reconciliation':
    case 'needsreconciliation':
      return 'needs_reconciliation';
    default:
      return 'failed';
  }
}

function runFromJson(value: unknown): RunSummary {
  const item = asObject(value);
  return {
    runId: String(item.run_id ?? ''),
    status: remoteStatus(item.status),
    kind: String(item.kind ?? 'task'),
    createdAtMs: Number(item.created_at_ms ?? Date.now()),
    updatedAtMs: Number(item.updated_at_ms ?? Date.now()),
    ...(typeof item.workspace_id === 'string' ? { workspaceId: item.workspace_id } : {}),
    ...(typeof item.model_label === 'string' ? { modelLabel: item.model_label } : {}),
    pendingApprovalCount: Number(item.pending_approval_count ?? 0),
  };
}

const ENDED: ReadonlySet<RunSummary['status']> = new Set(['completed', 'failed', 'cancelled', 'needs_reconciliation'] as const);

/** A run can hold more events than one answer carries. */
const EVENT_PAGE = 1_000;
const MAX_EVENT_PAGES = 20;
const SILENT_AFTER_MS = 5_000;

/** The node titles a chat with the beginning of its first prompt. */
function sessionTitle(value: unknown): string {
  return withoutContext(String(value ?? ''))
    .replace(/\s*… \(truncated for durable event\)$/, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** The node has used up the token when it answers. If its answer cannot be
 * used, the person has to know that the node now lists a device. */
function readAcceptance(response: HttpResponse, invitation: PairingInvitation): PairAcceptResponse {
  try {
    return parsePairAcceptResponse(response.body, invitation);
  } catch (error) {
    const deviceId = asObject(response.body).device_id;
    const reason = error instanceof Error ? error.message : 'The pairing answer cannot be used.';
    throw new Error(
      typeof deviceId === 'string'
        ? `${reason} The code is used up: remove ${deviceId} on the node and create a new code.`
        : reason,
    );
  }
}

export async function acceptRemoteInvitation(
  rawInvitation: string,
  alias: string,
  deviceName: string,
  client: PinnedHttpClient,
  allowUnpinnedDevelopmentTransport: boolean,
): Promise<PairingResult> {
  const invitation = parsePairingInvitation(rawInvitation);
  const response = await client.request({
    method: 'POST',
    url: `${invitation.runner_url}/v1/remote/pairings/accept`,
    expectedCertificateSha256: invitation.server_certificate_sha256,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      protocol_version: invitation.protocol_version,
      pairing_id: invitation.pairing_id,
      pairing_token: invitation.pairing_token,
      device_name: deviceName,
    }),
  });
  if (!response.ok) {
    throw new RemoteApiError(response.status, errorMessage(response));
  }
  const accepted = readAcceptance(response, invitation);
  const profile: NodeProfile = {
    mode: 'remote',
    protocolVersion: accepted.protocol_version,
    alias,
    runnerId: accepted.runner_id,
    runnerUrl: invitation.runner_url,
    deviceId: accepted.device_id,
    certificateSha256: invitation.server_certificate_sha256,
    certificatePem: invitation.server_certificate_pem ?? response.peerCertificatePem ?? '',
    secretGeneration: accepted.secret_generation,
    // The accept response is authoritative because a node may down-scope an
    // invitation. Never retain a capability the node declined at pairing.
    capabilities: [...accepted.capabilities],
    scopes: accepted.scopes,
    nextSequence: 1,
    pairedAtMs: Date.now(),
    notificationPreference: 'local',
    allowUnpinnedDevelopmentTransport,
  };
  return { invitation, accepted, profile };
}

export class RemoteNodeTransport implements NodeTransport {
  readonly mode = 'remote' as const;
  /** Settles when the last request that was asked for has its answer. */
  private last: Promise<unknown> = Promise.resolve();
  private sequence: number;

  constructor(
    private readonly profile: NodeProfile,
    private readonly deviceSecret: string,
    private readonly client: PinnedHttpClient,
  ) {
    // The node only asks that the number grows. The time does, also when the
    // system ended the app before the last number could be saved.
    this.sequence = Math.max(profile.nextSequence, Date.now());
  }

  /** The number that the next request will carry. */
  get nextSequence(): number {
    return this.sequence;
  }

  /** One request at a time. The node refuses a number that is not higher than
   * the last one it saw, and two requests that are on their way together can
   * arrive in either order. */
  private call(
    method: 'GET' | 'POST' | 'DELETE',
    pathAndQuery: string,
    payload?: JsonObject,
  ): Promise<unknown> {
    const answer = this.last.then(async () => {
      try {
        return await this.send(method, pathAndQuery, payload);
      } catch (error) {
        // The node looks at the number before anything else happens, so this
        // request did nothing there. It is sent once more, well above.
        if (!(error instanceof RemoteApiError) || error.status !== 409 || !/sequence was already passed/i.test(error.message)) {
          throw error;
        }
        this.sequence = Math.max(this.sequence, Date.now()) + 60 * 60 * 1000;
        return this.send(method, pathAndQuery, payload);
      }
    });
    this.last = answer.catch(() => undefined);
    return answer;
  }

  private async send(
    method: 'GET' | 'POST' | 'DELETE',
    pathAndQuery: string,
    payload?: JsonObject,
  ): Promise<unknown> {
    if (!pathAndQuery.startsWith('/v1/remote/') || /[\r\n]/.test(pathAndQuery)) {
      throw new Error('Remote path is outside the versioned API.');
    }
    const body = payload ? JSON.stringify(payload) : '';
    const sequence = this.sequence;
    this.sequence += 1;
    const timestampMs = Date.now();
    const nonce = bytesToUrlSafeBase64(getRandomBytes(18));
    const commandId = `cmd-${bytesToUrlSafeBase64(getRandomBytes(18))}`;
    const signature = signCanonicalRequest(
      this.deviceSecret,
      {
        protocolVersion: this.profile.protocolVersion ?? 1,
        deviceId: this.profile.deviceId,
        secretGeneration: this.profile.secretGeneration,
        sequence,
        timestampMs,
        nonce,
      },
      method,
      pathAndQuery,
      body,
    );
    const request = {
      method,
      url: `${this.profile.runnerUrl}${pathAndQuery}`,
      expectedCertificateSha256: this.profile.certificateSha256,
      headers: {
        'content-type': 'application/json',
        'x-little-monkey-device': this.profile.deviceId,
        'x-little-monkey-key-generation': this.profile.secretGeneration.toString(),
        'x-little-monkey-sequence': sequence.toString(),
        'x-little-monkey-timestamp-ms': timestampMs.toString(),
        'x-little-monkey-nonce': nonce,
        'x-little-monkey-command': commandId,
        'x-little-monkey-signature': signature,
      },
      ...(body ? { body } : {}),
    } as const;

    let lastError: unknown;
    const startedAtMs = Date.now();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await this.client.request(request);
        if (!response.ok) {
          if (response.status === 404 || response.status === 501) {
            throw new RemoteFeatureUnavailableError(pathAndQuery);
          }
          if (response.status === 401 && /device is revoked/i.test(errorMessage(response))) {
            throw new DeviceRevokedError();
          }
          throw new RemoteApiError(response.status, errorMessage(response));
        }
        return response.body;
      } catch (error) {
        if (
          error instanceof RemoteApiError ||
          error instanceof RemoteFeatureUnavailableError ||
          error instanceof DeviceRevokedError ||
          error instanceof CertificateMismatchError ||
          error instanceof PinningUnavailableError
        ) {
          throw error;
        }
        lastError = error;
        // A computer that is switched off does not refuse the connection, it says
        // nothing. Asking again would only take as long once more.
        if (Date.now() - startedAtMs > SILENT_AFTER_MS) break;
        if (attempt < 2) await wait(150 * 2 ** attempt);
      }
    }
    throw new NodeUnreachableError(lastError instanceof Error ? lastError.message : '');
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.call('GET', '/v1/remote/runs');
      return true;
    } catch (error) {
      if (error instanceof NodeUnreachableError) return false;
      // The node is there; it only does not show its runs to this phone.
      if (error instanceof RemoteApiError && error.status === 403) return true;
      // Everything else has a reason that the person has to see.
      throw error;
    }
  }

  async listSessions(): Promise<SessionSummary[]> {
    const data = asObject(await this.call('GET', '/v1/remote/mobile/sessions'));
    return Array.isArray(data.sessions)
      ? data.sessions.map((value) => {
          const item = asObject(value);
          return {
            id: String(item.id ?? ''),
            title: sessionTitle(item.title),
            modelLabel: String(item.model_label ?? ''),
            updatedAtMs: Number(item.updated_at_ms ?? 0),
            unreadCount: Number(item.unread_count ?? 0),
          };
        })
      : [];
  }

  async listMessages(sessionId: string): Promise<ChatMessage[]> {
    const data = asObject(
      await this.call('GET', `/v1/remote/mobile/sessions/${encodeURIComponent(sessionId)}/messages`),
    );
    return Array.isArray(data.messages)
      ? data.messages.map((value) => {
          const item = asObject(value);
          const role = item.role === 'assistant' || item.role === 'system' ? item.role : 'user';
          return {
            id: String(item.id ?? ''),
            sessionId,
            role,
            text: role === 'user' ? withoutContext(String(item.text ?? '')) : String(item.text ?? ''),
            createdAtMs: Number(item.created_at_ms ?? 0),
            delivery: 'sent',
            ...(role === 'user' && item.task_state === 'queued' ? { awaitingReply: true } : {}),
          };
        })
      : [];
  }

  async sendMessage(sessionId: string, text: string, earlier: readonly ChatMessage[] = []): Promise<ChatMessage> {
    const data = asObject(
      await this.call(
        'POST',
        `/v1/remote/mobile/sessions/${encodeURIComponent(sessionId)}/messages`,
        { text: withContext(earlier, text) },
      ),
    );
    const message = asObject(data.message);
    return {
      id: String(message.id ?? `remote-${Date.now()}`),
      sessionId,
      role: 'user',
      text,
      createdAtMs: Number(message.created_at_ms ?? Date.now()),
      delivery: 'sent',
      awaitingReply: true,
    };
  }

  async listRuns(): Promise<RunSummary[]> {
    const data = asObject(await this.call('GET', '/v1/remote/runs'));
    return Array.isArray(data.runs) ? data.runs.map(runFromJson) : [];
  }

  async listRunEvents(runId: string, after = 0): Promise<RunEventSummary[]> {
    const events: RunEventSummary[] = [];
    let cursor = after;
    for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
      const data = asObject(
        await this.call(
          'GET',
          `/v1/remote/runs/${encodeURIComponent(runId)}/events?after=${cursor}&limit=${EVENT_PAGE}`,
        ),
      );
      const loaded = Array.isArray(data.events)
        ? data.events.map((value): RunEventSummary => {
            const event = asObject(value);
            const envelope = asObject(event.event);
            return {
              runId,
              sequence: Number(event.sequence ?? 0),
              occurredAtMs: Number(event.occurred_at_ms ?? 0),
              type: String(envelope.type ?? 'unknown'),
              payload: asObject(envelope.payload),
            };
          })
        : [];
      events.push(...loaded);
      const next = loaded.at(-1)?.sequence ?? cursor;
      if (loaded.length < EVENT_PAGE || next <= cursor) break;
      cursor = next;
    }
    return events;
  }

  async fetchArtifact(runId: string, artifactId: string): Promise<RemoteArtifact> {
    const value = asObject(
      await this.call(
        'GET',
        `/v1/remote/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactId)}`,
      ),
    );
    const artifact: RemoteArtifact = {
      artifactId: String(value.artifact_id ?? ''),
      runId: String(value.run_id ?? ''),
      name: String(value.name ?? artifactId),
      mediaType: String(value.media_type ?? 'application/octet-stream'),
      contentSha256: String(value.content_sha256 ?? ''),
      sizeBytes: Number(value.size_bytes ?? 0),
      contentBase64: String(value.content_base64 ?? ''),
    };
    if (artifact.artifactId !== artifactId || artifact.runId !== runId) {
      throw new Error('Remote artifact identity does not match the requested run.');
    }
    verifiedArtifactBytes(artifact);
    return artifact;
  }

  async cancelRun(runId: string): Promise<void> {
    await this.call('POST', `/v1/remote/runs/${encodeURIComponent(runId)}/cancel`, {
      reason: 'Cancelled from the paired mobile controller',
    });
  }

  async engageKillSwitch(): Promise<void> {
    await this.call('POST', '/v1/remote/kill', {});
  }

  async listApprovals(runs: RunSummary[]): Promise<ApprovalRequest[]> {
    const approvals = await Promise.all(
      runs
        // The node goes on listing what nobody answered after the run is over.
        .filter((run) => run.pendingApprovalCount > 0 && !ENDED.has(run.status))
        .map(async (run) => {
          const evidence = this.profile.capabilities.includes('view_events')
            ? await this.listRunEvents(run.runId).catch(() => [] as RunEventSummary[])
            : [];
          const data = asObject(
            await this.call('GET', `/v1/remote/runs/${encodeURIComponent(run.runId)}/approvals`),
          );
          return Array.isArray(data.approvals)
            ? data.approvals.filter((value) => !(Number(asObject(value).expires_at_ms ?? Infinity) <= Date.now())).map((value): ApprovalRequest => {
                const item = asObject(value);
                const requestId = String(item.request_id ?? '');
                const requestEvent = evidence.find(
                  (event) => event.type === 'permission_requested' && event.payload.request_id === requestId,
                );
                const operation = proposedOperation(evidence, requestEvent?.payload.tool_call_id);
                const risk = requestEvent?.payload.risk_level;
                return {
                  requestId,
                  runId: run.runId,
                  operationSha256: String(item.operation_sha256 ?? ''),
                  title: String(item.tool_name ?? 'Tool approval'),
                  detail:
                    operation?.detail ||
                    (typeof requestEvent?.payload.detail === 'string'
                      ? requestEvent.payload.detail
                      : 'This phone may not see what exactly it does. Look at it on the computer.'),
                  ...(operation ? { operation: operation.text } : {}),
                  requestedAtMs: requestEvent?.occurredAtMs ?? Number(item.expires_at_ms ?? Date.now()) - 60_000,
                  risk: approvalRisk(risk),
                  state: 'pending',
                };
              })
            : [];
        }),
    );
    return approvals.flat();
  }

  async decideApproval(approval: ApprovalRequest, decision: ApprovalDecision): Promise<void> {
    await this.call('POST', `/v1/remote/runs/${encodeURIComponent(approval.runId)}/approve`, {
      request_id: approval.requestId,
      operation_sha256: approval.operationSha256,
      decision,
    });
  }

  async listWorkflows(): Promise<SavedWorkflow[]> {
    const data = asObject(await this.call('GET', '/v1/remote/mobile/workflows'));
    return Array.isArray(data.workflows)
      ? data.workflows.map((value) => {
          const item = asObject(value);
          return {
            id: String(item.id ?? ''),
            name: String(item.name ?? 'Saved workflow'),
            summary: String(item.summary ?? ''),
            requiredCapabilities: ['run_workflows'],
            ...(typeof item.last_run_at_ms === 'number' ? { lastRunAtMs: item.last_run_at_ms } : {}),
          };
        })
      : [];
  }

  async launchWorkflow(workflowId: string): Promise<RunSummary> {
    const data = asObject(
      await this.call('POST', `/v1/remote/mobile/workflows/${encodeURIComponent(workflowId)}/runs`, {}),
    );
    return runFromJson(data.run);
  }

  async sendCapture(capture: CaptureDraft): Promise<{ captureId: string }> {
    let contentBase64: string | null = null;
    let contentSha256: string | null = null;
    if (capture.localUri) {
      contentBase64 = await FileSystem.readAsStringAsync(capture.localUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      let bytes: Uint8Array;
      try {
        bytes = toByteArray(contentBase64);
      } catch {
        throw new Error('Capture file could not be encoded safely.');
      }
      if (bytes.length > this.profile.scopes.max_artifact_bytes) {
        throw new Error('Capture exceeds this device grant artifact budget.');
      }
      contentSha256 = sha256Hex(bytes);
    }
    const data = asObject(
      await this.call('POST', '/v1/remote/mobile/captures', {
        capture_id: capture.id,
        kind: capture.kind,
        title: capture.title,
        text: capture.text ?? null,
        content_base64: contentBase64,
        content_sha256: contentSha256,
        mime_type: capture.mimeType ?? null,
        size_bytes: capture.sizeBytes ?? null,
      }),
    );
    return { captureId: String(data.capture_id ?? capture.id) };
  }

  async revokeDevice(): Promise<void> {
    await this.call('DELETE', '/v1/remote/mobile/devices/self');
  }
}
