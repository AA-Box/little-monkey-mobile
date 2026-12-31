import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { toByteArray } from 'base64-js';
import { Check, FileText, MessageCircle, Square, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Text, View } from 'react-native';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, radius, spacing } from '../design/tokens';
import { RemoteArtifact, RunEventSummary, SavedCopy } from '../domain/types';
import type { RootStack } from '../navigation/RootNavigator';
import { emptyReply, withEvents } from '../services/chatRun';
import { explain, toolLabel } from '../services/messages';
import { copyFreshness, relativeTime } from '../services/offlineState';
import { chatsOfRuns, runTitle, RUNNING, STATUS_WORDS } from '../services/runLabels';
import { useApp } from '../state/AppProvider';
import { ApprovalCard } from '../ui/ApprovalCard';
import { Button, Empty, Group, Notice, Page, Row, Section } from '../ui/components';
import { Markdown } from '../ui/Markdown';

const TEXT_SHOWN = 32_000;
const EVENTS_SHOWN = 200;
const READ_AGAIN_MS = 3_000;

function utf8(base64: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(toByteArray(base64));
  } catch {
    return null;
  }
}

function clock(value: number): string {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function RunScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Run'>) {
  const { runId } = route.params;
  const styles = useStyles();
  const { colors } = useTheme();
  const { snapshot, actions } = useApp();
  const [timeline, setTimeline] = useState<SavedCopy<RunEventSummary[]> | null>(null);
  const [artifact, setArtifact] = useState<SavedCopy<RemoteArtifact> | null>(null);
  const [busy, setBusy] = useState<string | null>('events');
  const [error, setError] = useState<string | null>(null);
  const [showEvents, setShowEvents] = useState(false);
  const run = snapshot.runs.find((candidate) => candidate.runId === runId);
  const chat = useMemo(() => chatsOfRuns(snapshot.messages).get(runId), [runId, snapshot.messages]);
  const active = run ? RUNNING.includes(run.status) : false;
  const online = snapshot.sync.reachability === 'online';
  const capabilities = snapshot.profile?.capabilities ?? [];
  const approvals = snapshot.approvals.filter((item) => item.runId === runId && item.state === 'pending');

  const load = useCallback(
    () =>
      actions
        .loadRunEvents(runId)
        .then((loaded) => {
          setTimeline(loaded);
          setError(null);
        })
        .catch((cause: unknown) => setError(explain(cause, 'What happened in this run could not be loaded.')))
        .finally(() => setBusy((current) => (current === 'events' ? null : current))),
    [actions, runId],
  );

  useEffect(() => {
    void load();
    if (!active || !online) return;
    const timer = setInterval(() => void load(), READ_AGAIN_MS);
    return () => clearInterval(timer);
  }, [active, load, online]);

  const events = useMemo(() => timeline?.value ?? [], [timeline]);
  const result = useMemo(() => withEvents({ ...emptyReply('', ''), runId }, events), [events, runId]);
  const artifacts = events.filter((event) => event.type === 'artifact_added' && typeof event.payload.artifact_id === 'string');
  // The text of the answer arrives in very many small events.
  const listed = events.filter((event) => event.type !== 'model_delta');
  const old = timeline ? copyFreshness(snapshot, timeline) : null;

  async function openArtifact(artifactId: string) {
    setBusy(artifactId);
    setError(null);
    try {
      setArtifact(await actions.fetchArtifact(runId, artifactId));
    } catch (cause) {
      setError(explain(cause, 'The file could not be opened.'));
    } finally {
      setBusy(null);
    }
  }

  function confirmStop() {
    Alert.alert('Stop this run?', 'What it already changed on the computer stays changed.', [
      { text: 'Keep running', style: 'cancel' },
      {
        text: 'Stop',
        style: 'destructive',
        onPress: () => {
          setBusy('stop');
          setError(null);
          void actions.cancelRun(runId).catch((cause) => setError(explain(cause, 'The run was not stopped.'))).finally(() => setBusy(null));
        },
      },
    ]);
  }

  return (
    <Page onBack={navigation.goBack} title={run ? STATUS_WORDS[run.status] : 'Run'}>
      <View style={styles.head}>
        <Text selectable style={styles.title}>{run ? runTitle(run, chat) : runId}</Text>
        {run ? <Text style={styles.muted}>{`${run.modelLabel ? `${run.modelLabel}. ` : ''}Started ${relativeTime(run.createdAtMs)}.`}</Text> : null}
      </View>
      {old?.stale && old.asOfMs ? <Notice>{`Saved copy, ${relativeTime(old.asOfMs)}. It may have changed since.`}</Notice> : null}
      {error ? <Notice action="Try again" onAction={() => void load()} tone="bad">{error}</Notice> : null}
      {approvals.map((approval) => <ApprovalCard approval={approval} key={approval.requestId} />)}

      {result.steps.length > 0 ? (
        <Section title="What it did">
          <Group>
            {result.steps.map((step) => (
              <View key={step.id} style={styles.step}>
                {step.state === 'done' ? <Check color={colors.good} size={18} strokeWidth={2.3} /> : step.state === 'failed' ? <X color={colors.bad} size={18} strokeWidth={2.3} /> : <ActivityIndicator color={colors.muted} size={16} />}
                <Text style={styles.stepName}>{toolLabel(step.tool)}</Text>
                <Text numberOfLines={2} style={styles.stepDetail}>{step.detail}</Text>
              </View>
            ))}
          </Group>
        </Section>
      ) : null}
      {result.text || result.note ? <Section title={result.state === 'failed' ? 'Why it failed' : 'Result'}><Markdown text={result.text || result.note || ''} /></Section> : null}

      {artifacts.length > 0 ? (
        <Section title="Files">
          <Group>
            {artifacts.map((event) => {
              const id = String(event.payload.artifact_id);
              return (
                <Row
                  detail={typeof event.payload.size_bytes === 'number' ? `${Math.max(1, Math.round(event.payload.size_bytes / 1024)).toLocaleString()} KB` : 'File'}
                  icon={FileText}
                  key={id}
                  onPress={() => void openArtifact(id)}
                  right={busy === id ? <ActivityIndicator color={colors.muted} size="small" /> : undefined}
                  title={String(event.payload.name ?? id)}
                />
              );
            })}
          </Group>
          {artifact ? <Preview copy={artifact} /> : null}
        </Section>
      ) : null}

      {busy === 'events' ? <ActivityIndicator color={colors.muted} /> : null}
      {timeline && events.length === 0 ? <Empty detail="It may not have started yet." title="Nothing recorded for this run" /> : null}
      <View style={styles.buttons}>
        {chat ? <Button icon={MessageCircle} label="Open chat" onPress={() => navigation.popTo('Chat', { sessionId: chat.sessionId, askedAtMs: Date.now() })} tone="secondary" /> : null}
        {active && capabilities.includes('cancel') ? <Button busy={busy === 'stop'} disabled={!online} icon={Square} label="Stop" onPress={confirmStop} tone="bad" /> : null}
        {listed.length > 0 ? <Button label={showEvents ? 'Hide the record' : `Show the record (${listed.length})`} onPress={() => setShowEvents(!showEvents)} tone="plain" /> : null}
      </View>
      {showEvents ? (
        <View style={styles.events}>
          {listed.slice(0, EVENTS_SHOWN).map((event) => (
            <View key={event.sequence} style={styles.event}>
              <Text style={styles.time}>{clock(event.occurredAtMs)}</Text>
              <Text style={styles.eventName}>{event.type.replaceAll('_', ' ')}</Text>
            </View>
          ))}
          <Text selectable style={styles.time}>{runId}</Text>
        </View>
      ) : null}
    </Page>
  );
}

const KEPT = {
  kept: 'Checked against its digest. A copy stays on this phone.',
  too_large: 'Checked against its digest. Too large to keep on this phone.',
  credential: 'Checked against its digest. Not kept on this phone, because it seems to contain a password or key.',
  unavailable: 'Checked against its digest. Not kept on this phone.',
} as const satisfies Record<SavedCopy<unknown>['offline'], string>;

function Preview({ copy }: { copy: SavedCopy<RemoteArtifact> }) {
  const styles = useStyles();
  const artifact = copy.value;
  const text = artifact.mediaType.startsWith('text/') || artifact.mediaType.includes('json') ? utf8(artifact.contentBase64) : null;
  return (
    <View style={styles.preview}>
      <Text style={styles.stepName}>{artifact.name}</Text>
      {artifact.mediaType.startsWith('image/') ? (
        <Image accessibilityLabel={artifact.name} resizeMode="contain" source={{ uri: `data:${artifact.mediaType};base64,${artifact.contentBase64}` }} style={styles.image} />
      ) : text !== null ? (
        artifact.mediaType.includes('markdown') ? <Markdown text={text.slice(0, TEXT_SHOWN)} /> : <Text selectable style={styles.code}>{text.slice(0, TEXT_SHOWN)}</Text>
      ) : (
        <Text style={styles.muted}>This kind of file has no preview. Open it on the computer.</Text>
      )}
      <Text style={styles.muted}>{KEPT[copy.offline]}</Text>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  head: { gap: spacing.xs },
  title: { color: colors.ink, fontFamily: fonts.bold, fontSize: 21, lineHeight: 28 },
  muted: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  step: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  stepName: { color: colors.ink, fontFamily: fonts.medium, fontSize: 15, lineHeight: 21 },
  stepDetail: { flex: 1, color: colors.muted, fontFamily: fonts.mono, fontSize: 13, lineHeight: 19 },
  buttons: { gap: spacing.sm },
  events: { gap: spacing.sm },
  event: { flexDirection: 'row', gap: spacing.md },
  eventName: { flex: 1, color: colors.ink, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  time: { color: colors.muted, fontFamily: fonts.mono, fontSize: 13, lineHeight: 20 },
  preview: { gap: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.lineStrong, padding: spacing.lg },
  image: { width: '100%', height: 280, borderRadius: radius.sm },
  code: { color: colors.ink, fontFamily: fonts.mono, fontSize: 13, lineHeight: 20 },
}));
