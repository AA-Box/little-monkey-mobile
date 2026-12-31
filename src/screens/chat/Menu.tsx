import { Activity, Inbox, LucideIcon, Settings, SquarePen, Workflow } from 'lucide-react-native';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { themedStyles, useTheme } from '../../design/theme';
import { fonts, radius, spacing } from '../../design/tokens';
import { SessionSummary } from '../../domain/types';
import { useApp } from '../../state/AppProvider';
import { StatusDot } from '../../ui/components';

export type Destination = 'Activity' | 'Workflows' | 'Captures' | 'Settings';

const DAY_MS = 86_400_000;

/** Chats by day, newest first, as they come from the computer. */
function byDay(sessions: SessionSummary[]): { title: string; sessions: SessionSummary[] }[] {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const groups = [
    { title: 'Today', from: midnight },
    { title: 'Yesterday', from: midnight - DAY_MS },
    { title: 'Last 7 days', from: midnight - 7 * DAY_MS },
    { title: 'Earlier', from: -Infinity },
  ].map((group) => ({ ...group, sessions: [] as SessionSummary[] }));
  for (const session of sessions) groups.find((group) => session.updatedAtMs >= group.from)?.sessions.push(session);
  return groups.filter((group) => group.sessions.length > 0);
}

export function Menu({ current, onChat, onOpen }: {
  current: string | null;
  onChat: (sessionId: string | null) => void;
  onOpen: (destination: Destination) => void;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { snapshot } = useApp();
  const approvals = snapshot.approvals.filter((item) => item.state === 'pending').length;
  const waiting = snapshot.queue.filter((item) => item.payload.kind !== 'chat').length;
  const { capabilities } = snapshot.profile!;
  return (
    <View style={[styles.menu, { paddingTop: insets.top + spacing.sm, paddingLeft: insets.left }]}>
      <Text style={styles.name}>Little Monkey</Text>
      <View style={styles.places}>
        <Place icon={SquarePen} label="New chat" onPress={() => onChat(null)} />
        <Place count={approvals} icon={Activity} label="Activity" onPress={() => onOpen('Activity')} />
        {capabilities.includes('view_tasks') ? <Place icon={Workflow} label="Workflows" onPress={() => onOpen('Workflows')} /> : null}
        {capabilities.includes('capture') ? <Place count={waiting} icon={Inbox} label="Captures" onPress={() => onOpen('Captures')} /> : null}
      </View>
      <ScrollView contentContainerStyle={styles.chats} style={styles.fill}>
        {snapshot.sessions.length === 0 ? <Text style={styles.nothing}>Your chats appear here.</Text> : null}
        {byDay(snapshot.sessions).map((group) => (
          <View key={group.title} style={styles.group}>
            <Text style={[styles.day, styles.groupDay]}>{group.title}</Text>
            {group.sessions.map((session) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: session.id === current }}
                key={session.id}
                onPress={() => onChat(session.id)}
                style={({ pressed }) => [styles.chat, (pressed || session.id === current) && styles.chosen]}
              >
                <Text numberOfLines={1} style={[styles.chatTitle, session.id === current && styles.chatTitleChosen]}>{session.title || 'Chat'}</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
      <Pressable
        accessibilityLabel={`${snapshot.profile!.alias}, settings`}
        accessibilityRole="button"
        onPress={() => onOpen('Settings')}
        style={({ pressed }) => [styles.foot, { paddingBottom: insets.bottom + spacing.sm }, pressed && styles.chosenFoot]}
      >
        <StatusDot state={snapshot.sync.reachability} />
        <View style={styles.fill}>
          <Text numberOfLines={1} style={styles.computer}>{snapshot.profile!.alias}</Text>
          <Text style={styles.day}>{snapshot.sync.reachability === 'online' ? 'Connected' : snapshot.sync.reachability === 'offline' ? 'Not connected' : 'Connecting'}</Text>
        </View>
        <FootIcon />
      </Pressable>
    </View>
  );
}

function FootIcon() {
  const { colors } = useTheme();
  return <Settings color={colors.muted} size={22} strokeWidth={1.9} />;
}

function Place({ icon: Icon, label, count = 0, onPress }: { icon: LucideIcon; label: string; count?: number; onPress: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable accessibilityLabel={count ? `${label}, ${count} waiting` : label} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.place, pressed && styles.chosen]}>
      <Icon color={colors.ink} size={21} strokeWidth={1.9} />
      <Text style={styles.placeLabel}>{label}</Text>
      {count > 0 ? <View style={styles.count}><Text style={styles.countText}>{count}</Text></View> : null}
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  menu: { flex: 1, backgroundColor: colors.surface },
  fill: { flex: 1 },
  name: { color: colors.ink, fontFamily: fonts.bold, fontSize: 22, lineHeight: 40, paddingHorizontal: spacing.xl },
  places: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  place: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.md, paddingHorizontal: spacing.md },
  placeLabel: { flex: 1, color: colors.ink, fontFamily: fonts.medium, fontSize: 16 },
  count: { minWidth: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.coral, paddingHorizontal: 7 },
  countText: { color: '#12161C', fontFamily: fonts.bold, fontSize: 13 },
  chats: { paddingHorizontal: spacing.md, paddingVertical: spacing.lg, gap: spacing.lg },
  group: { gap: 2 },
  day: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  groupDay: { paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  nothing: { color: colors.muted, fontFamily: fonts.regular, fontSize: 15, paddingHorizontal: spacing.md },
  chat: { minHeight: 44, justifyContent: 'center', borderRadius: radius.md, paddingHorizontal: spacing.md },
  chatTitle: { color: colors.ink, fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  chatTitleChosen: { fontFamily: fonts.medium },
  chosen: { backgroundColor: colors.line },
  chosenFoot: { backgroundColor: colors.line },
  foot: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineStrong, paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  computer: { color: colors.ink, fontFamily: fonts.medium, fontSize: 16, lineHeight: 22 },
}));
