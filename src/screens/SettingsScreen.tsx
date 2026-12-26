import { useIsFocused } from '@react-navigation/native';
import React, { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Bell, BellOff, KeyRound, LogOut, ShieldCheck, Trash2 } from 'lucide-react-native';

import { colors, spacing } from '../design/tokens';
import { NodeProfile } from '../domain/types';
import { nativePinningAvailable } from '../protocol/nativeHttp';
import { useApp } from '../state/AppProvider';
import { ActionButton, Badge, Card, Header, InlineError, Screen, SectionTitle, uiStyles } from '../ui/components';

export function SettingsScreen() {
  const { snapshot, actions } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const profile = snapshot.profile!;
  // The copies are not part of the snapshot: read them again when the tab opens.
  useIsFocused();
  const offline = actions.offlineUsage();

  async function setNotifications(preference: NodeProfile['notificationPreference']) {
    setBusy(`notify:${preference}`);
    setError(null);
    setNotice(null);
    try {
      const registration = await actions.setNotificationPreference(preference);
      setNotice(registration?.detail ?? (preference === 'off' ? 'Notifications are off.' : 'Local notifications are enabled.'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Notification setup failed.');
    } finally {
      setBusy(null);
    }
  }

  async function deleteCopies() {
    setBusy('copies');
    setError(null);
    try {
      await actions.deleteOfflineCopies();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The saved copies could not be deleted.');
    } finally {
      setBusy(null);
    }
  }

  function confirmUnpair() {
    Alert.alert('Unpair this device?', 'The app asks the node to revoke this device, deletes the device secret from SecureStore, and clears local controller state with every saved copy. If revocation cannot be confirmed, the pairing screen will show the node-side cleanup required.', [
      { text: 'Keep paired', style: 'cancel' },
      {
        text: 'Unpair',
        style: 'destructive',
        onPress: () => {
          setBusy('unpair');
          void actions.unpair().catch((cause) => setError(cause instanceof Error ? cause.message : 'Unpairing failed.')).finally(() => setBusy(null));
        },
      },
    ]);
  }

  return (
    <Screen>
      <Header eyebrow="Device boundary" title="Pairing & privacy" subtitle="Inspect exactly what this device can do, where its identity is pinned, and which actions were accepted or denied." />

      <Card tone="protected">
        <View style={uiStyles.between}>
          <View style={uiStyles.row}><ShieldCheck color={colors.protected} size={23} /><Text style={uiStyles.strong}>{profile.alias}</Text></View>
          <Badge tone="protected">{profile.mode}</Badge>
        </View>
        <Text style={uiStyles.caption}>Runner {profile.runnerId}</Text>
        <Text selectable style={uiStyles.mono}>{profile.runnerUrl}</Text>
        <Text style={uiStyles.caption}>Pinned certificate SHA-256</Text>
        <Text selectable style={uiStyles.mono}>{profile.certificateSha256}</Text>
        {profile.allowUnpinnedDevelopmentTransport && !nativePinningAvailable ? <Badge tone="warning">development transport is unpinned</Badge> : <Badge tone="protected">pin required</Badge>}
      </Card>

      <SectionTitle>Capabilities</SectionTitle>
      <Card>
        <View style={styles.capabilities}>
          {profile.capabilities.map((capability) => <Badge key={capability} tone={['approve', 'cancel', 'kill', 'admin'].includes(capability) ? 'warning' : 'neutral'}>{capability.replaceAll('_', ' ')}</Badge>)}
        </View>
        <Text style={uiStyles.caption}>Visible workspaces: {profile.scopes.workspace_ids.join(', ') || 'none'} · Exact runs: {profile.scopes.run_ids.join(', ') || 'none'} · Artifact cap: {profile.scopes.max_artifact_bytes.toLocaleString()} bytes</Text>
      </Card>

      <SectionTitle>Notifications</SectionTitle>
      <Card>
        <Text style={uiStyles.muted}>Local notifications work without a hosted service while the app refreshes. Push-ready registration additionally needs a physical device, EAS project ID, platform credentials, and node delivery support.</Text>
        <View style={uiStyles.row}>
          <ActionButton label="Off" tone="ghost" icon={<BellOff color={colors.text} size={17} />} onPress={() => void setNotifications('off')} busy={busy === 'notify:off'} />
          <ActionButton label="Local" tone="secondary" icon={<Bell color={colors.text} size={17} />} onPress={() => void setNotifications('local')} busy={busy === 'notify:local'} />
          <ActionButton label="Push-ready" icon={<Bell color={colors.white} size={17} />} onPress={() => void setNotifications('push-ready')} busy={busy === 'notify:push-ready'} />
        </View>
        <Badge tone="primary">current: {profile.notificationPreference}</Badge>
        {notice ? <Text style={uiStyles.caption}>{notice}</Text> : null}
      </Card>

      <SectionTitle>Reading without the node</SectionTitle>
      <Card>
        <Text style={uiStyles.muted}>Timelines and artifacts that you open stay readable on this phone, next to the last lists of runs and chats. The least recently opened ones are deleted when the space is used up, and all of them when you unpair.</Text>
        <Text style={uiStyles.strong}>{offline.entries} saved · {(offline.bytes / 1_048_576).toFixed(1)} of {Math.round(offline.limitBytes / 1_048_576)} MB</Text>
        <ActionButton label="Delete saved copies" tone="ghost" icon={<Trash2 color={colors.text} size={17} />} onPress={() => void deleteCopies()} disabled={offline.entries === 0} busy={busy === 'copies'} />
      </Card>

      <SectionTitle>Recent device audit</SectionTitle>
      {snapshot.audit.length === 0 ? <Card><Text style={uiStyles.muted}>No controller actions have been recorded on this device.</Text></Card> : snapshot.audit.slice(0, 20).map((entry, index) => (
        <Card key={`${entry.timestampMs}-${entry.requestDigest}-${index}`}>
          <View style={uiStyles.between}>
            <View style={uiStyles.row}><KeyRound color={colors.textMuted} size={17} /><Text style={uiStyles.strong}>{entry.capability.replaceAll('_', ' ')}</Text></View>
            <Badge tone={entry.result === 'accepted' ? 'protected' : entry.result === 'denied' || entry.result === 'failed' ? 'danger' : 'warning'}>{entry.result}</Badge>
          </View>
          <Text selectable numberOfLines={2} style={uiStyles.mono}>{entry.requestDigest}</Text>
          <Text style={uiStyles.caption}>{new Date(entry.timestampMs).toLocaleString()} · {entry.deviceId}</Text>
        </Card>
      ))}

      <Card tone="danger">
        <Text style={uiStyles.strong}>Local controller data</Text>
        <Text style={uiStyles.muted}>Clearing the queue does not execute or retract anything. Unpairing requests remote revocation when online, deletes the SecureStore credential, then removes local state.</Text>
        <View style={uiStyles.row}>
          <ActionButton label="Clear offline queue" tone="ghost" icon={<Trash2 color={colors.text} size={17} />} onPress={() => actions.clearQueue()} disabled={snapshot.queue.length === 0} />
          <ActionButton label="Unpair device" tone="danger" icon={<LogOut color={colors.white} size={17} />} onPress={confirmUnpair} busy={busy === 'unpair'} />
        </View>
      </Card>

      <InlineError message={error} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  capabilities: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
