import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Play } from 'lucide-react-native';
import React, { useState } from 'react';

import type { RootStack } from '../navigation/RootNavigator';
import { explain } from '../services/messages';
import { listFreshness, relativeTime } from '../services/offlineState';
import { useApp } from '../state/AppProvider';
import { Button, Empty, Group, Notice, Page, Row } from '../ui/components';

export function WorkflowsScreen({ navigation }: NativeStackScreenProps<RootStack, 'Workflows'>) {
  const { snapshot, actions, refreshing } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const online = snapshot.sync.reachability === 'online';
  const allowed = snapshot.profile?.capabilities.includes('run_workflows') ?? false;
  const freshness = listFreshness(snapshot, 'workflows');

  async function start(id: string, name: string) {
    setBusy(id);
    setError(null);
    setStarted(null);
    try {
      await actions.launchWorkflow(id);
      setStarted(online ? `${name} was started.` : `${name} waits until you send it. You find it under Captures.`);
    } catch (cause) {
      setError(explain(cause, 'The workflow was not started.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Page onBack={navigation.goBack} onRefresh={() => void actions.refresh()} refreshing={refreshing} title="Workflows">
      {freshness.stale && freshness.asOfMs && !refreshing ? <Notice>{`Saved copy, ${relativeTime(freshness.asOfMs)}.`}</Notice> : null}
      {error ? <Notice action="Close" onAction={() => setError(null)} tone="bad">{error}</Notice> : null}
      {started ? <Notice action={online ? 'Activity' : 'Captures'} onAction={() => navigation.navigate(online ? 'Activity' : 'Captures')} tone="quiet">{started}</Notice> : null}
      {!allowed ? <Notice>This pairing may show workflows, but not start them.</Notice> : null}
      {snapshot.workflows.length === 0 ? (
        <Empty detail="Workflows that you save in Little Monkey on the computer can be started from here." title="No workflows yet" />
      ) : (
        <Group>
          {snapshot.workflows.map((workflow) => (
            <Row
              detail={[workflow.summary, workflow.lastRunAtMs ? `Last started ${relativeTime(workflow.lastRunAtMs)}` : null].filter(Boolean).join('\n')}
              key={workflow.id}
              lines={2}
              right={allowed ? <Button busy={busy === workflow.id} disabled={busy !== null} icon={Play} label="Start" onPress={() => void start(workflow.id, workflow.name)} tone="secondary" /> : undefined}
              title={workflow.name}
            />
          ))}
        </Group>
      )}
    </Page>
  );
}
