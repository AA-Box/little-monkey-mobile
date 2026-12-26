import React, { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { CloudOff, RefreshCw, ShieldCheck, UploadCloud } from 'lucide-react-native';

import { colors, spacing } from '../design/tokens';
import { heldCount, listFreshness, relativeTime } from '../services/offlineState';
import { useApp } from '../state/AppProvider';
import { ActionButton, Badge, Card, Header, InlineError, Screen, SectionTitle, StaleNotice, uiStyles } from '../ui/components';

export function HomeScreen() {
  const { snapshot, actions } = useApp();
  const [busy, setBusy] = useState<'refresh' | 'sync' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const profile = snapshot.profile!;
  const online = snapshot.sync.reachability === 'online';
  const held = heldCount(snapshot.queue);

  async function run(kind: 'refresh' | 'sync') {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'refresh') await actions.refresh();
      else await actions.syncNow();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The operation failed.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen>
      <Header
        eyebrow={profile.mode === 'demo' ? 'Demo controller' : 'Paired controller'}
        title={profile.alias}
        subtitle="One place to see what is active, what is waiting for you, and what is safely held offline."
      />

      <Card tone={online ? 'protected' : 'warning'}>
        <View style={uiStyles.between}>
          <View style={uiStyles.row}>
            {online ? <ShieldCheck color={colors.protected} size={24} /> : <CloudOff color={colors.warning} size={24} />}
            <View>
              <Text style={uiStyles.strong}>{online ? 'Node online' : 'Node unavailable'}</Text>
              <Text style={uiStyles.caption}>{snapshot.sync.message}</Text>
            </View>
          </View>
          <Badge tone={online ? 'protected' : 'warning'}>{snapshot.sync.state}</Badge>
        </View>
        <Text style={uiStyles.caption}>Last synchronized {relativeTime(snapshot.sync.lastSyncAtMs)} · Device {profile.deviceId}</Text>
        <View style={uiStyles.row}>
          <ActionButton label="Refresh" tone="secondary" icon={<RefreshCw color={colors.text} size={17} />} onPress={() => void run('refresh')} busy={busy === 'refresh'} />
          <ActionButton label={`Sync queue (${snapshot.queue.length})`} icon={<UploadCloud color={colors.white} size={17} />} onPress={() => void run('sync')} busy={busy === 'sync'} disabled={!online || snapshot.queue.length === 0} />
        </View>
      </Card>

      {profile.mode === 'demo' ? (
        <Card>
          <View style={styles.demoToggle}>
            <View style={styles.demoCopy}>
              <Text style={uiStyles.strong}>Demo connectivity</Text>
              <Text style={uiStyles.caption}>Turn this off to verify that what you opened stays readable, and that prompts, captures, and workflows stay visibly queued.</Text>
            </View>
            <Switch
              accessibilityLabel="Demo node online"
              value={online}
              onValueChange={(value) => actions.setDemoConnectivity(value)}
              trackColor={{ false: colors.borderStrong, true: colors.protected }}
            />
          </View>
        </Card>
      ) : null}

      <SectionTitle>Today</SectionTitle>
      <StaleNotice view={listFreshness(snapshot, 'runs')} reachability={snapshot.sync.reachability} />
      <View style={styles.metrics}>
        <Metric label="Waiting approvals" value={snapshot.approvals.filter((item) => item.state === 'pending').length} tone="warning" />
        <Metric label="Active runs" value={snapshot.runs.filter((run) => ['queued', 'running', 'waiting_approval'].includes(run.status)).length} tone="primary" />
        <Metric label="Queued offline" value={snapshot.queue.length} tone={snapshot.queue.length ? 'warning' : 'protected'} />
        <Metric label="Unread chats" value={snapshot.sessions.reduce((sum, session) => sum + session.unreadCount, 0)} tone="neutral" />
      </View>

      <SectionTitle>Offline queue</SectionTitle>
      {online && held > 0 ? (
        <Card tone="warning">
          <Text style={uiStyles.strong}>{held === 1 ? 'One item waits for you' : `${held} items wait for you`}</Text>
          <Text style={uiStyles.muted}>The node is back. What was queued while it was away is not sent by itself: check it below, remove what is out of date, then send the rest.</Text>
          <ActionButton label="Send the queue now" icon={<UploadCloud color={colors.white} size={17} />} onPress={() => void run('sync')} busy={busy === 'sync'} />
        </Card>
      ) : null}
      {snapshot.queue.length === 0 ? (
        <Card><Text style={uiStyles.muted}>Nothing is waiting. Offline work will be listed here before it can execute.</Text></Card>
      ) : snapshot.queue.slice(0, 8).map((item) => (
        <Card key={item.id} tone={item.state === 'failed' ? 'danger' : 'warning'}>
          <View style={uiStyles.between}>
            <Text style={uiStyles.strong}>{item.payload.kind}</Text>
            <Badge tone={item.state === 'failed' ? 'danger' : 'warning'}>{item.state === 'queued' && item.held ? 'waits for you' : item.state}</Badge>
          </View>
          <Text numberOfLines={3} style={uiStyles.muted}>
            {item.payload.kind === 'chat'
              ? item.payload.text
              : item.payload.kind === 'workflow'
                ? item.payload.workflowId
                : `${item.payload.capture.kind} · ${item.payload.capture.title}`}
          </Text>
          {item.lastError ? <Text style={uiStyles.caption}>{item.lastError}</Text> : null}
          <ActionButton label="Remove from queue" tone="ghost" onPress={() => actions.removeQueueItem(item.id)} />
        </Card>
      ))}

      <InlineError message={error} />
    </Screen>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone: 'neutral' | 'warning' | 'protected' | 'primary' }) {
  return (
    <Card style={styles.metricCard}>
      <Text style={styles.metricValue}>{value}</Text>
      <Text style={uiStyles.caption}>{label}</Text>
      <Badge tone={tone}>{value === 0 ? 'clear' : 'open'}</Badge>
    </Card>
  );
}

const styles = StyleSheet.create({
  demoToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  demoCopy: { flex: 1, gap: spacing.xs },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  metricCard: { flexBasis: '46%', flexGrow: 1 },
  metricValue: { color: colors.text, fontSize: 30, fontFamily: 'AtkinsonHyperlegible_700Bold' },
});
