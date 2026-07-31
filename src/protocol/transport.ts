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

export interface NodeTransport {
  readonly mode: 'demo' | 'remote';
  checkHealth(): Promise<boolean>;
  listSessions(): Promise<SessionSummary[]>;
  listMessages(sessionId: string): Promise<ChatMessage[]>;
  sendMessage(sessionId: string, text: string): Promise<ChatMessage>;
  listRuns(): Promise<RunSummary[]>;
  listRunEvents(runId: string): Promise<RunEventSummary[]>;
  fetchArtifact(runId: string, artifactId: string): Promise<RemoteArtifact>;
  cancelRun(runId: string): Promise<void>;
  engageKillSwitch(): Promise<void>;
  listApprovals(runs: RunSummary[]): Promise<ApprovalRequest[]>;
  decideApproval(approval: ApprovalRequest, decision: ApprovalDecision): Promise<void>;
  listWorkflows(): Promise<SavedWorkflow[]>;
  launchWorkflow(workflowId: string): Promise<RunSummary>;
  sendCapture(capture: CaptureDraft): Promise<{ captureId: string }>;
  revokeDevice(): Promise<void>;
}

export interface PairingResult {
  invitation: PairingInvitation;
  accepted: PairAcceptResponse;
  profile: NodeProfile;
}

export class RemoteFeatureUnavailableError extends Error {
  constructor(feature: string) {
    super(
      `${feature} is not exposed by this node. Update the desktop/homelab node to the mobile remote API extension.`,
    );
    this.name = 'RemoteFeatureUnavailableError';
  }
}
