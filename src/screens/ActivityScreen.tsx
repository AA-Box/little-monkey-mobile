import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { OctagonX } from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';

import { RunSummary } from '../domain/types';
import type { RootStack } from '../navigation/RootNavigator';
import { explain } from '../services/messages';
import { listFreshness, relativeTime } from '../services/offlineState';
import { chatsOfRuns, runTitle, RUNNING, STATUS_WORDS, statusTone } from '../services/runLabels';
import { useApp } from '../state/AppProvider';
import { ApprovalCard } from '../ui/ApprovalCard';
import { Button, Empty, Group, Notice, Page, Row, Section } from '../ui/components';

const FINISHED_SHOWN = 30;

export function ActivityScreen({ navigation }: NativeStackScreenProps<RootStack, 'Activity'>) {
  const { snapshot, actions, refreshing } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [all, setAll] = useState(false);
  const chats = useMemo(() => chatsOfRuns(snapshot.messages), [snapshot.messages]);
  const approvals = snapshot.approvals.filter((item) => item.state === 'pending');
  const runs = [...snapshot.runs].sort((left, right) => right.updatedAtMs - left.updatedAtMs);
  const active = runs.filter((run) => RUNNING.includes(run.status));
  const finished = runs.filter((run) => !RUNNING.includes(run.status));
  const freshness = listFreshness(snapshot, 'runs');
  const online = snapshot.sync.reachability === 'online';

  useEffect(() => {
    void actions.refresh();
  }, [actions]);

  function confirmKill() {
    Alert.alert('Stop everything?', 'Every run on the computer is cancelled, and nothing new starts until you release the emergency stop there.', [
      { text: 'Back', style: 'cancel' },
      {
        text: 'Stop everything',
        style: 'destructive',
        onPress: () => {
          setStopping(true);
          setError(null);
          void actions.engageKillSwitch().catch((cause) => setError(explain(cause, 'Nothing was stopped.'))).finally(() => setStopping(false));
        },
      },
    ]);
  }

  const row = (run: RunSummary) => (
    <Row
      detail={`${run.modelLabel ? `${run.modelLabel}, ` : ''}${relativeTime(run.updatedAtMs)}`}
      key={run.runId}
      onPress={() => navigation.navigate('Run', { runId: run.runId })}
      title={runTitle(run, chats.get(run.runId))}
      {...(run.status === 'completed' ? {} : { value: STATUS_WORDS[run.status] })}
      valueTone={statusTone(run.status)}
    />
  );

  return (
    <Page onBack={navigation.goBack} onRefresh={() => void actions.refresh()} refreshing={refreshing} title="Activity">
      {freshness.stale && !refreshing ? (
        <Notice action="Try again" onAction={() => void actions.refresh()}>
          {freshness.asOfMs ? `Saved copy, ${relativeTime(freshness.asOfMs)}. ${online ? 'It could not be loaded again.' : 'The computer is not connected.'}` : 'Not loaded from the computer yet.'}
        </Notice>
      ) : null}
      {error ? <Notice action="Close" onAction={() => setError(null)} tone="bad">{error}</Notice> : null}
      {approvals.length > 0 ? (
        <Section title="Waits for your answer">
          {approvals.map((approval) => {
            const chat = chats.get(approval.runId);
            return <ApprovalCard approval={approval} key={approval.requestId} {...(chat ? { from: `For “${chat.prompt}”` } : {})} />;
          })}
        </Section>
      ) : null}
      {active.length > 0 ? <Section title="Running"><Group>{active.map(row)}</Group></Section> : null}
      {finished.length > 0 ? (
        <Section title="Finished">
          <Group>{(all ? finished : finished.slice(0, FINISHED_SHOWN)).map(row)}</Group>
          {!all && finished.length > FINISHED_SHOWN ? <Button label={`Show all ${finished.length}`} onPress={() => setAll(true)} tone="plain" /> : null}
        </Section>
      ) : null}
      {runs.length === 0 ? (
        <Empty detail="Answers, workflows and tasks that run on the computer appear here. You only see runs in the workspaces that the pairing names." title="Nothing has run yet" />
      ) : null}
      {snapshot.profile?.capabilities.includes('kill') ? (
        <Button busy={stopping} disabled={!online} icon={OctagonX} label="Emergency stop" onPress={confirmKill} tone="bad" />
      ) : null}
    </Page>
  );
}
