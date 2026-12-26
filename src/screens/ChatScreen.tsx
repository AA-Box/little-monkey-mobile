import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MessageCircle, Send } from 'lucide-react-native';

import { colors, minimumTouchTarget, radius, spacing, typography } from '../design/tokens';
import { chatFreshness, listFreshness } from '../services/offlineState';
import { useApp } from '../state/AppProvider';
import { Badge, Card, EmptyState, Header, InlineError, Screen, SectionTitle, StaleNotice, uiStyles } from '../ui/components';

export function ChatScreen() {
  const { snapshot, actions } = useApp();
  const [selectedId, setSelectedId] = useState<string | null>(snapshot.sessions[0]?.id ?? null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canChat = snapshot.profile?.capabilities.includes('chat') ?? false;
  const selected = useMemo(
    () => snapshot.sessions.find((session) => session.id === selectedId) ?? snapshot.sessions[0] ?? null,
    [selectedId, snapshot.sessions],
  );
  const savedMessages = selected ? snapshot.messages[selected.id] : undefined;
  const messages = savedMessages ?? [];
  const { reachability } = snapshot.sync;

  async function send() {
    if (!selected || !draft.trim()) return;
    const text = draft.trim();
    setBusy(true);
    setError(null);
    try {
      await actions.sendMessage(selected.id, text);
      setDraft('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Message could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Header
        eyebrow="Node conversations"
        title="Chat"
        subtitle="The node keeps model credentials and workspace authority. Prompts written offline stay on this phone until you send them."
      />

      {!canChat ? (
        <Card tone="warning">
          <Text style={uiStyles.strong}>Chat is not in this device grant</Text>
          <Text style={uiStyles.muted}>The current daemon pairing protocol exposes run control and evidence only. Pair with a node that explicitly grants the mobile chat extension to enable this surface.</Text>
        </Card>
      ) : null}

      <SectionTitle>Sessions</SectionTitle>
      {snapshot.sessions.length > 0 || reachability !== 'online' ? (
        <StaleNotice view={listFreshness(snapshot, 'sessions')} reachability={reachability} />
      ) : null}
      {snapshot.sessions.length === 0 ? (
        <EmptyState title="No shared sessions" detail="Refresh the node. If runs load but sessions do not, the paired node has not enabled its mobile session API extension." />
      ) : (
        <View style={styles.sessionList}>
          {snapshot.sessions.map((session) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selected?.id === session.id }}
              key={session.id}
              onPress={() => setSelectedId(session.id)}
              style={({ pressed }) => [styles.session, selected?.id === session.id && styles.sessionSelected, pressed && styles.pressed]}
            >
              <MessageCircle color={selected?.id === session.id ? colors.primary : colors.textMuted} size={19} />
              <View style={styles.sessionCopy}>
                <Text numberOfLines={1} style={uiStyles.strong}>{session.title}</Text>
                <Text numberOfLines={1} style={uiStyles.caption}>{session.modelLabel}</Text>
              </View>
              {session.unreadCount > 0 ? <Badge tone="primary">{session.unreadCount}</Badge> : null}
            </Pressable>
          ))}
        </View>
      )}

      {selected ? (
        <>
          <SectionTitle>{selected.title}</SectionTitle>
          <StaleNotice
            view={chatFreshness(snapshot, selected.id)}
            reachability={reachability}
            {...(savedMessages ? { detail: 'Only the newest messages are kept.' } : {})}
          />
          <Card style={styles.transcript}>
            {messages.length === 0 ? <Text style={uiStyles.muted}>{savedMessages ? 'No messages in this session.' : 'This chat is not among the copies on this phone.'}</Text> : messages.map((message) => (
              <View key={message.id} style={[styles.message, message.role === 'user' ? styles.messageUser : styles.messageAssistant]}>
                <View style={uiStyles.between}>
                  <Text style={styles.role}>{message.role}</Text>
                  <Badge tone={message.delivery === 'queued' ? 'warning' : message.delivery === 'failed' ? 'danger' : 'neutral'}>{message.delivery}</Badge>
                </View>
                <Text selectable style={uiStyles.body}>{message.text}</Text>
              </View>
            ))}
          </Card>
          <View style={styles.composer}>
            <TextInput
              accessibilityLabel="Message"
              editable={canChat && !busy}
              multiline
              onChangeText={setDraft}
              onSubmitEditing={() => void send()}
              placeholder={reachability === 'online' ? 'Message the paired node…' : 'Prompt will wait on this phone…'}
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              value={draft}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={reachability === 'online' ? 'Send message' : 'Queue message'}
              accessibilityState={{ disabled: !canChat || !draft.trim() || busy, busy }}
              disabled={!canChat || !draft.trim() || busy}
              onPress={() => void send()}
              style={({ pressed }) => [styles.send, pressed && styles.pressed, (!canChat || !draft.trim() || busy) && styles.disabled]}
            >
              <Send color={colors.white} size={20} />
            </Pressable>
          </View>
        </>
      ) : null}

      <InlineError message={error} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  sessionList: { gap: spacing.sm },
  session: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, padding: spacing.md },
  sessionSelected: { borderColor: colors.primary, backgroundColor: colors.surfaceRaised },
  sessionCopy: { flex: 1 },
  pressed: { opacity: 0.75 },
  transcript: { gap: spacing.sm },
  message: { gap: spacing.sm, borderRadius: radius.md, padding: spacing.md },
  messageUser: { alignSelf: 'flex-end', width: '88%', backgroundColor: '#16375A' },
  messageAssistant: { alignSelf: 'flex-start', width: '94%', backgroundColor: colors.surfaceRaised },
  role: { color: colors.textMuted, fontFamily: typography.bold, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.7 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  input: { flex: 1, minHeight: minimumTouchTarget, maxHeight: 144, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.lg, backgroundColor: colors.surface, color: colors.text, fontFamily: typography.regular, fontSize: 16, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  send: { width: 50, height: 50, borderRadius: radius.pill, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
});
