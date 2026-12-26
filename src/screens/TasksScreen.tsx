import { toByteArray } from 'base64-js';
import React, { useState } from 'react';
import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertTriangle, FileText, RefreshCw, ShieldAlert, Square, Workflow } from 'lucide-react-native';

import { colors, radius, spacing, typography } from '../design/tokens';
import { AppSnapshot, ApprovalDecision, ApprovalRequest, RemoteArtifact, RunEventSummary, RunSummary, SavedCopy } from '../domain/types';
import { copyFreshness, listFreshness } from '../services/offlineState';
import { useApp } from '../state/AppProvider';
import { ActionButton, Badge, Card, EmptyState, Header, InlineError, Screen, SectionTitle, StaleNotice, uiStyles } from '../ui/components';

function runTone(status: RunSummary['status']): 'neutral' | 'protected' | 'warning' | 'danger' | 'primary' {
  if (status === 'completed') return 'protected';
  if (status === 'failed' || status === 'needs_reconciliation') return 'danger';
  if (status === 'waiting_approval' || status === 'paused') return 'warning';
  if (status === 'running' || status === 'cancelling') return 'primary';
  return 'neutral';
}

function utf8(base64: string): string | null {
  try {
    return new TextDecoder().decode(toByteArray(base64));
  } catch {
    return null;
  }
}

export function TasksScreen() {
  const { snapshot, actions } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [eventsByRun, setEventsByRun] = useState<Record<string, SavedCopy<RunEventSummary[]>>>({});
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [artifact, setArtifact] = useState<SavedCopy<RemoteArtifact> | null>(null);
  const pendingApprovals = snapshot.approvals.filter((item) => item.state === 'pending');
  const { reachability } = snapshot.sync;
  const online = reachability === 'online';

  async function decide(approval: ApprovalRequest, decision: ApprovalDecision) {
    setBusy(`approval:${approval.requestId}`);
    setError(null);
    try {
      await actions.decideApproval(approval, decision);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Approval decision failed.');
    } finally {
      setBusy(null);
    }
  }

  function confirmApproval(approval: ApprovalRequest, decision: ApprovalDecision) {
    const label = decision === 'deny' ? 'Deny' : decision === 'allow_for_run' ? 'Allow for run' : 'Allow once';
    Alert.alert(
      `${label}?`,
      `${approval.title}\n\nDigest: ${approval.operationSha256}\n\nThe node will reject this if the operation changed or expired.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: label, style: decision === 'deny' ? 'destructive' : 'default', onPress: () => void decide(approval, decision) },
      ],
    );
  }

  async function toggleRun(run: RunSummary) {
    if (openRunId === run.runId) {
      setOpenRunId(null);
      setArtifact(null);
      return;
    }
    setOpenRunId(run.runId);
    setArtifact(null);
    // Read again every time: what was loaded before stays on screen meanwhile.
    setBusy(`events:${run.runId}`);
    setError(null);
    try {
      const events = await actions.loadRunEvents(run.runId);
      setEventsByRun((current) => ({ ...current, [run.runId]: events }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Run evidence could not be loaded.');
    } finally {
      setBusy(null);
    }
  }

  async function loadArtifact(runId: string, artifactId: string) {
    setBusy(`artifact:${artifactId}`);
    setError(null);
    try {
      setArtifact(await actions.fetchArtifact(runId, artifactId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Artifact could not be verified.');
    } finally {
      setBusy(null);
    }
  }

  function confirmCancel(run: RunSummary) {
    Alert.alert('Cancel this run?', `${run.kind} · ${run.runId}\n\nCancellation is sent immediately and is never queued offline.`, [
      { text: 'Keep running', style: 'cancel' },
      {
        text: 'Cancel run',
        style: 'destructive',
        onPress: () => {
          setBusy(`cancel:${run.runId}`);
          setError(null);
          void actions.cancelRun(run.runId).catch((cause) => setError(cause instanceof Error ? cause.message : 'Cancellation failed.')).finally(() => setBusy(null));
        },
      },
    ]);
  }

  function confirmKill() {
    Alert.alert('Emergency stop every active run?', 'This engages the paired node kill switch immediately. It cannot be queued and requires the explicit kill capability.', [
      { text: 'Back', style: 'cancel' },
      {
        text: 'Emergency stop',
        style: 'destructive',
        onPress: () => {
          setBusy('kill');
          setError(null);
          void actions.engageKillSwitch().catch((cause) => setError(cause instanceof Error ? cause.message : 'Emergency stop failed.')).finally(() => setBusy(null));
        },
      },
    ]);
  }

  return (
    <Screen>
      <Header eyebrow="Audit-ready control" title="Tasks & approvals" subtitle="Inspect run evidence, answer digest-bound approvals, start granted workflows, and cancel work without copying node secrets." />

      <View style={uiStyles.between}>
        <SectionTitle>Approvals</SectionTitle>
        <Badge tone={pendingApprovals.length ? 'warning' : 'protected'}>{pendingApprovals.length} waiting</Badge>
      </View>
      <StaleNotice
        view={listFreshness(snapshot, 'approvals')}
        reachability={reachability}
        {...(online ? {} : { detail: 'An answer needs the node and is never queued.' })}
      />
      {pendingApprovals.length === 0 ? (
        <EmptyState title="Nothing needs approval" detail="New permission waits appear here after a refresh and can also trigger a local notification." />
      ) : pendingApprovals.map((approval) => (
        <Card key={approval.requestId} tone="warning">
          <View style={uiStyles.between}>
            <View style={uiStyles.row}><ShieldAlert color={colors.warning} size={21} /><Text style={uiStyles.strong}>{approval.title}</Text></View>
            <Badge tone="warning">{approval.risk}</Badge>
          </View>
          <Text style={uiStyles.muted}>{approval.detail}</Text>
          <Text selectable style={uiStyles.mono}>{approval.operationSha256}</Text>
          <View style={uiStyles.row}>
            <ActionButton label="Allow once" onPress={() => confirmApproval(approval, 'allow_once')} busy={busy === `approval:${approval.requestId}`} disabled={!online} />
            <ActionButton label="Allow for run" tone="secondary" onPress={() => confirmApproval(approval, 'allow_for_run')} disabled={!online || busy !== null} />
            <ActionButton label="Deny" tone="danger" onPress={() => confirmApproval(approval, 'deny')} disabled={!online || busy !== null} />
          </View>
        </Card>
      ))}

      <View style={uiStyles.between}>
        <SectionTitle>Runs</SectionTitle>
        <ActionButton label="Refresh" tone="ghost" icon={<RefreshCw color={colors.text} size={16} />} onPress={() => void actions.refresh()} />
      </View>
      <StaleNotice view={listFreshness(snapshot, 'runs')} reachability={reachability} />
      {snapshot.runs.length === 0 ? (
        <EmptyState title="No visible runs" detail="The pairing invitation may be limited to exact run or workspace identifiers. Out-of-scope runs are intentionally invisible." />
      ) : snapshot.runs.map((run) => {
        const open = openRunId === run.runId;
        const timeline = eventsByRun[run.runId];
        const events = timeline?.value ?? [];
        const canCancel = ['queued', 'running', 'waiting_approval', 'paused'].includes(run.status);
        return (
          <Card key={run.runId}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => void toggleRun(run)} style={({ pressed }) => [uiStyles.between, pressed && styles.pressed]}>
              <View style={styles.runCopy}>
                <Text style={uiStyles.strong}>{run.kind}</Text>
                <Text numberOfLines={1} style={uiStyles.caption}>{run.modelLabel ?? 'Node model'} · {run.runId}</Text>
              </View>
              <Badge tone={runTone(run.status)}>{run.status.replaceAll('_', ' ')}</Badge>
            </Pressable>
            {open ? (
              <View style={styles.detail}>
                {busy === `events:${run.runId}` ? <Text style={uiStyles.muted}>Loading verified event history…</Text> : null}
                {timeline ? <StaleNotice view={copyFreshness(snapshot, timeline)} reachability={reachability} /> : null}
                {events.map((event) => {
                  const artifactId = event.type === 'artifact_added' && typeof event.payload.artifact_id === 'string' ? event.payload.artifact_id : null;
                  return (
                    <View key={event.sequence} style={styles.event}>
                      <View style={uiStyles.between}>
                        <Text style={styles.eventType}>#{event.sequence} · {event.type.replaceAll('_', ' ')}</Text>
                        <Text style={uiStyles.caption}>{new Date(event.occurredAtMs).toLocaleTimeString()}</Text>
                      </View>
                      {artifactId ? (
                        <ActionButton label={`Verify & open ${String(event.payload.name ?? artifactId)}`} tone="secondary" icon={<FileText color={colors.text} size={16} />} onPress={() => void loadArtifact(run.runId, artifactId)} busy={busy === `artifact:${artifactId}`} />
                      ) : null}
                    </View>
                  );
                })}
                {events.length === 0 && busy !== `events:${run.runId}` ? <Text style={uiStyles.muted}>{timeline ? 'No event rows were returned for this run.' : 'This timeline is not among the copies on this phone.'}</Text> : null}
                {artifact?.value.runId === run.runId ? <ArtifactPreview copy={artifact} snapshot={snapshot} /> : null}
                {canCancel && snapshot.profile?.capabilities.includes('cancel') ? (
                  <ActionButton label="Cancel run" tone="danger" icon={<Square color={colors.white} size={15} />} onPress={() => confirmCancel(run)} busy={busy === `cancel:${run.runId}`} disabled={!online} />
                ) : null}
              </View>
            ) : null}
          </Card>
        );
      })}

      <SectionTitle>Saved workflows</SectionTitle>
      {snapshot.workflows.length > 0 ? (
        <StaleNotice
          view={listFreshness(snapshot, 'workflows')}
          reachability={reachability}
          {...(online ? {} : { detail: 'A start is put into the queue and waits for you to send it.' })}
        />
      ) : null}
      {!snapshot.profile?.capabilities.includes('run_workflows') ? (
        <Card tone="warning"><Text style={uiStyles.muted}>This pairing does not grant the mobile workflow extension.</Text></Card>
      ) : snapshot.workflows.length === 0 ? (
        <EmptyState title="No workflows shared" detail="The node may not expose its mobile workflow extension yet." />
      ) : snapshot.workflows.map((workflow) => (
        <Card key={workflow.id}>
          <View style={uiStyles.row}><Workflow color={colors.primary} size={20} /><Text style={uiStyles.strong}>{workflow.name}</Text></View>
          <Text style={uiStyles.muted}>{workflow.summary}</Text>
          <ActionButton label="Start workflow" onPress={() => void actions.launchWorkflow(workflow.id)} />
        </Card>
      ))}

      {snapshot.profile?.capabilities.includes('kill') ? (
        <Card tone="danger">
          <View style={uiStyles.row}><AlertTriangle color={colors.danger} size={22} /><Text style={uiStyles.strong}>Node emergency stop</Text></View>
          <Text style={uiStyles.muted}>Cancels active runs and engages the node kill switch. The local node remains the final authority.</Text>
          <ActionButton label="Emergency stop" tone="danger" onPress={confirmKill} busy={busy === 'kill'} disabled={!online} />
        </Card>
      ) : null}

      <InlineError message={error} />
    </Screen>
  );
}

const OFFLINE_NOTE = {
  kept: 'Kept on this phone for reading without the node.',
  too_large: 'Too large to keep on this phone; reading it again needs the node.',
  credential: 'Not kept on this phone, because it seems to contain a credential.',
  unavailable: 'Not kept on this phone; reading it again needs the node.',
} as const satisfies Record<SavedCopy<unknown>['offline'], string>;

function ArtifactPreview({ copy, snapshot }: { copy: SavedCopy<RemoteArtifact>; snapshot: AppSnapshot }) {
  const artifact = copy.value;
  const text = artifact.mediaType.startsWith('text/') || artifact.mediaType.includes('json') ? utf8(artifact.contentBase64) : null;
  return (
    <Card tone="protected">
      <View style={uiStyles.between}>
        <Text style={uiStyles.strong}>{artifact.name}</Text>
        <Badge tone="protected">verified</Badge>
      </View>
      <Text selectable style={uiStyles.mono}>{artifact.contentSha256}</Text>
      <Text style={uiStyles.caption}>{artifact.mediaType} · {artifact.sizeBytes.toLocaleString()} bytes</Text>
      <StaleNotice view={copyFreshness(snapshot, copy)} reachability={snapshot.sync.reachability} />
      {copy.stale ? null : <Text style={uiStyles.caption}>{OFFLINE_NOTE[copy.offline]}</Text>}
      {artifact.mediaType.startsWith('image/') ? (
        <Image accessibilityLabel={artifact.name} resizeMode="contain" source={{ uri: `data:${artifact.mediaType};base64,${artifact.contentBase64}` }} style={styles.artifactImage} />
      ) : text !== null ? (
        <Text selectable style={styles.artifactText}>{text.slice(0, 32_000)}</Text>
      ) : (
        <Text style={uiStyles.muted}>Binary content passed digest verification. Preview is intentionally limited to images and bounded text.</Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.75 },
  runCopy: { flex: 1, minWidth: 0 },
  detail: { gap: spacing.md, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  event: { gap: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceRaised, padding: spacing.md },
  eventType: { color: colors.text, fontFamily: typography.bold, fontSize: 13 },
  artifactImage: { width: '100%', height: 260, borderRadius: radius.md, backgroundColor: colors.canvas },
  artifactText: { maxHeight: 320, borderRadius: radius.md, backgroundColor: colors.canvas, color: colors.text, fontFamily: 'monospace', fontSize: 12, lineHeight: 18, padding: spacing.md },
});
