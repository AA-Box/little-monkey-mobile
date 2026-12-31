import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { Check, Minus } from 'lucide-react-native';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, spacing } from '../design/tokens';
import { DeviceCapability } from '../domain/types';
import type { RootStack } from '../navigation/RootNavigator';
import { nativePinningAvailable } from '../protocol/nativeHttp';
import { AppearanceChoice } from '../services/settings';
import { explain } from '../services/messages';
import { relativeTime } from '../services/offlineState';
import { useApp } from '../state/AppProvider';
import { Button, Group, Notice, Page, Row, Section, Segments } from '../ui/components';

const APPEARANCES: readonly { value: AppearanceChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** In the order in which they matter to somebody who holds the phone. */
const ABILITIES: readonly [DeviceCapability, string][] = [
  ['chat', 'Chat'],
  ['approve', 'Allow or deny actions'],
  ['cancel', 'Stop runs'],
  ['view_events', 'See answers while they are written'],
  ['read_artifacts', 'Open files that a run made'],
  ['run_workflows', 'Start workflows'],
  ['capture', 'Save captures'],
  ['kill', 'Emergency stop'],
];

const AUDIT_WORDS: Partial<Record<DeviceCapability, string>> = {
  chat: 'Message',
  approve: 'Answer to an action',
  cancel: 'Stopped a run',
  run_workflows: 'Started a workflow',
  capture: 'Capture',
  kill: 'Emergency stop',
};
const RESULT_WORDS = { accepted: 'Accepted', denied: 'Denied', queued: 'Waiting', failed: 'Failed' } as const;

export function SettingsScreen({ navigation }: NativeStackScreenProps<RootStack, 'Settings'>) {
  const styles = useStyles();
  const { colors, choice, choose } = useTheme();
  const { snapshot, actions, refreshing } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [security, setSecurity] = useState(false);
  const [audit, setAudit] = useState(false);
  const profile = snapshot.profile!;
  const { reachability, lastSyncAtMs } = snapshot.sync;
  // The copies are not part of the snapshot: read them again when the page opens.
  useIsFocused();
  const copies = actions.offlineUsage();
  const switchColors = { false: colors.lineStrong, true: colors.good };

  async function attempt(name: string, operation: () => Promise<unknown>, fallback: string) {
    setBusy(name);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError(explain(cause, fallback));
    } finally {
      setBusy(null);
    }
  }

  function confirmDisconnect() {
    Alert.alert(
      profile.mode === 'demo' ? 'Leave the demo?' : `Disconnect from ${profile.alias}?`,
      profile.mode === 'demo'
        ? 'You can open it again at any time.'
        : 'The computer forgets this phone, and everything that was read from it is deleted here. Your chats stay on the computer. To connect again you need a new code.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: profile.mode === 'demo' ? 'Leave' : 'Disconnect',
          style: 'destructive',
          onPress: () => void attempt('disconnect', actions.unpair, 'The phone was not disconnected.'),
        },
      ],
    );
  }

  return (
    <Page onBack={navigation.goBack} title="Settings">
      {error ? <Notice action="Close" onAction={() => setError(null)} tone="bad">{error}</Notice> : null}
      <Section title={profile.alias}>
        <Group>
          <Row
            detail={reachability === 'online' ? `Checked ${relativeTime(lastSyncAtMs)}` : lastSyncAtMs ? `Last seen ${relativeTime(lastSyncAtMs)}` : 'Not reached yet'}
            right={<Button busy={refreshing} label="Check" onPress={() => void actions.refresh()} tone="plain" />}
            title={reachability === 'online' ? 'Connected' : reachability === 'offline' ? 'Not connected' : 'Connecting'}
          />
          {profile.mode === 'remote' ? <Row title="Address" value={profile.runnerUrl.replace('https://', '')} /> : null}
          {profile.mode === 'demo' ? (
            <Row
              detail="Switch it off to see the app without a connection."
              right={<Switch accessibilityLabel="Demo computer is on" onValueChange={actions.setDemoConnectivity} thumbColor="#FFFFFF" trackColor={switchColors} value={reachability === 'online'} />}
              title="Demo computer"
            />
          ) : null}
        </Group>
      </Section>

      <Section note="Decided on the computer when the code was made. To change it, make a new code there." title="What this phone may do">
        <Group>
          {ABILITIES.map(([capability, label]) => {
            const allowed = profile.capabilities.includes(capability);
            return (
              <View accessibilityLabel={`${label}: ${allowed ? 'yes' : 'no'}`} accessible key={capability} style={styles.ability}>
                {allowed ? <Check color={colors.good} size={19} strokeWidth={2.3} /> : <Minus color={colors.muted} size={19} />}
                <Text style={[styles.abilityText, !allowed && styles.not]}>{label}</Text>
              </View>
            );
          })}
        </Group>
      </Section>

      <Section title="Appearance"><Segments label="Appearance" onChange={choose} options={APPEARANCES} value={choice} /></Section>

      <Section note="Shown while the app is open or was used shortly before." title="Notifications">
        <Group>
          <Row
            right={
              <Switch
                accessibilityLabel="Notifications"
                disabled={busy === 'notifications'}
                onValueChange={(on) => void attempt('notifications', () => actions.setNotificationPreference(on ? 'local' : 'off'), 'Notifications could not be changed.')}
                thumbColor="#FFFFFF"
                trackColor={switchColors}
                value={profile.notificationPreference !== 'off'}
              />
            }
            title="Actions that wait, and runs that end"
          />
        </Group>
      </Section>

      <Section note="Runs and files that you opened stay readable without the computer." title="Saved on this phone">
        <Group>
          <Row title={`${copies.entries} ${copies.entries === 1 ? 'copy' : 'copies'}`} value={`${(copies.bytes / (1024 * 1024)).toFixed(1)} MB`} />
          <Row disabled={copies.entries === 0 || busy === 'copies'} onPress={() => void attempt('copies', actions.deleteOfflineCopies, 'The copies were not deleted.')} title="Delete the copies" tone="bad" />
        </Group>
      </Section>

      <Section>
        <Group>
          <Row onPress={() => setSecurity(!security)} title={security ? 'Hide security details' : 'Security details'} />
          {security ? (
            <View style={styles.details}>
              <Detail label="Certificate of the computer (SHA-256)" value={profile.certificateSha256} />
              <Detail label="Checked" value={nativePinningAvailable || profile.mode === 'demo' ? 'With every request' : 'No. This build cannot compare certificates.'} />
              <Detail label="This phone" value={profile.deviceId} />
              <Detail label="Computer" value={`${profile.runnerId}, protocol ${profile.protocolVersion ?? 1}`} />
              <Detail label="Workspaces" value={profile.scopes.workspace_ids.join('\n') || 'None'} />
              <Detail label="Largest file" value={`${Math.round(profile.scopes.max_artifact_bytes / (1024 * 1024))} MB`} />
            </View>
          ) : null}
          <Row onPress={() => setAudit(!audit)} title={audit ? 'Hide what was sent' : 'What this phone sent'} />
          {audit ? (
            <View style={styles.details}>
              {snapshot.audit.length === 0 ? <Text style={styles.label}>Nothing yet.</Text> : null}
              {snapshot.audit.slice(0, 30).map((entry, index) => (
                <Detail key={`${entry.timestampMs}-${index}`} label={new Date(entry.timestampMs).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} value={`${AUDIT_WORDS[entry.capability] ?? entry.capability}: ${RESULT_WORDS[entry.result]}`} />
              ))}
            </View>
          ) : null}
        </Group>
      </Section>

      <Button busy={busy === 'disconnect'} label={profile.mode === 'demo' ? 'Leave the demo' : 'Disconnect'} onPress={confirmDisconnect} tone="bad" />
    </Page>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <Text selectable style={styles.value}>{value}</Text>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  ability: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  abilityText: { flex: 1, color: colors.ink, fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  not: { color: colors.muted },
  details: { gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  label: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  value: { color: colors.ink, fontFamily: fonts.mono, fontSize: 14, lineHeight: 20 },
}));
