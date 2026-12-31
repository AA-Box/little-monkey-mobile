import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ArrowDown, Camera, FileText, ImagePlus, Menu as MenuIcon, Mic, NotebookPen, SquarePen } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, KeyboardAvoidingView, NativeScrollEvent, NativeSyntheticEvent, Pressable, Text, View } from 'react-native';

import { themedStyles, useTheme } from '../../design/theme';
import { fonts, maximumContentWidth, radius, spacing } from '../../design/tokens';
import { ChatMessage } from '../../domain/types';
import type { RootStack } from '../../navigation/RootNavigator';
import { isFinished } from '../../services/chatRun';
import { explain } from '../../services/messages';
import { chatFreshness, relativeTime } from '../../services/offlineState';
import { pickTextFile, TextFile, withTextFile } from '../../services/textFile';
import { useApp } from '../../state/AppProvider';
import { useLiveReply } from '../../state/useLiveReply';
import { Button, Group, IconButton, Notice, Row, StatusDot, TopBar } from '../../ui/components';
import { Drawer } from '../../ui/Drawer';
import { useBottomSpace, useSideSpace } from '../../ui/insets';
import { Monkey } from '../../ui/Monkey';
import { Sheet } from '../../ui/Sheet';
import { Composer } from './Composer';
import { Destination, Menu } from './Menu';
import { Live, Message } from './Message';

const DEMO_PROMPTS = ['What can an answer look like?', 'Run the tests and tell me what fails'];

function newChatId(): string {
  const random = () => Math.random().toString(36).slice(2, 10);
  return `chat-${Date.now().toString(36)}-${random()}${random()}`;
}

export function ChatScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Chat'>) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { snapshot, actions, refreshing, error, clearError } = useApp();
  const focused = useIsFocused();
  const sides = useSideSpace();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [file, setFile] = useState<TextFile | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  const [sendingQueue, setSendingQueue] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [shownRequest, setShownRequest] = useState<number | null>(null);
  const [away, setAway] = useState(false);
  const listRef = useRef<FlatList<ChatMessage>>(null);

  const profile = snapshot.profile!;
  const { reachability } = snapshot.sync;
  const online = reachability === 'online';
  const canChat = profile.capabilities.includes('chat');
  const session = snapshot.sessions.find((candidate) => candidate.id === sessionId);
  const known = sessionId ? snapshot.messages[sessionId] : undefined;
  const messages = useMemo(() => [...(known ?? [])].reverse(), [known]);
  const reply = useLiveReply(focused ? sessionId : null);
  const draft = drafts[sessionId ?? ''] ?? '';
  const heldPrompts = snapshot.queue.filter((item) => item.payload.kind === 'chat').length;
  const otherApprovals = snapshot.approvals.filter((item) => item.state === 'pending' && item.runId !== reply?.runId).length;
  const isNew = !sessionId || (known !== undefined && known.length === 0);

  const setDraft = useCallback(
    (text: string) => setDrafts((current) => ({ ...current, [sessionId ?? '']: text })),
    [sessionId],
  );

  const show = useCallback((next: string | null) => {
    setSessionId(next);
    setFile(null);
    setProblem(null);
    setAway(false);
    setMenuOpen(false);
  }, []);

  const asked = route.params;
  if (asked && asked.askedAtMs !== shownRequest) {
    setShownRequest(asked.askedAtMs);
    show(asked.sessionId);
  }

  // What the list of chats brought along may be old, or nothing at all.
  useEffect(() => {
    if (!sessionId || !online) return;
    let active = true;
    void actions
      .loadMessages(sessionId)
      .catch((cause) => {
        if (active) setProblem(explain(cause, 'This chat could not be loaded.'));
      })
      .finally(() => {
        if (active) setLoadedId(sessionId);
      });
    return () => {
      active = false;
    };
  }, [actions, online, sessionId]);

  function send(text: string) {
    const target = sessionId ?? newChatId();
    setProblem(null);
    setDrafts((current) => ({ ...current, [sessionId ?? '']: '' }));
    setFile(null);
    setSessionId(target);
    void actions.sendMessage(target, withTextFile(text.trim(), file));
  }

  const edit = useCallback(
    (message: ChatMessage) => {
      const text = actions.takeBackMessage(message.sessionId, message.id);
      if (text !== null) setDrafts((current) => ({ ...current, [message.sessionId]: text }));
    },
    [actions],
  );
  const retry = useCallback(
    (message: ChatMessage) => {
      const text = actions.takeBackMessage(message.sessionId, message.id);
      if (text !== null) void actions.sendMessage(message.sessionId, text);
    },
    [actions],
  );

  async function stop(runId: string) {
    setStopping(runId);
    setProblem(null);
    try {
      await actions.cancelRun(runId);
    } catch (cause) {
      setProblem(explain(cause, 'The answer was not stopped.'));
    } finally {
      setStopping(null);
    }
  }

  async function sendHeld() {
    setSendingQueue(true);
    setProblem(null);
    try {
      await actions.syncNow();
    } catch (cause) {
      setProblem(explain(cause, 'The messages were not sent.'));
    } finally {
      setSendingQueue(false);
    }
  }

  async function addFile() {
    setAdding(false);
    setProblem(null);
    try {
      const picked = await pickTextFile();
      if (picked) setFile(picked);
    } catch (cause) {
      setProblem(explain(cause, 'The file could not be read.'));
    }
  }

  function capture(kind: 'photo' | 'camera' | 'file' | 'voice' | 'note') {
    setAdding(false);
    navigation.navigate('Captures', { start: kind });
  }

  function open(destination: Destination) {
    setMenuOpen(false);
    navigation.navigate(destination);
  }

  const canStop = reply !== null && reply.state !== 'waiting' && !isFinished(reply) && online && profile.capabilities.includes('cancel');
  const freshness = sessionId ? chatFreshness(snapshot, sessionId) : null;

  return (
    <Drawer menu={<Menu current={sessionId} onChat={show} onOpen={open} />} onChange={(next) => { Keyboard.dismiss(); setMenuOpen(next); }} open={menuOpen}>
      <TopBar
        left={<IconButton icon={MenuIcon} label="Menu" mark={otherApprovals > 0} onPress={() => { Keyboard.dismiss(); setMenuOpen(true); }} />}
        right={<IconButton disabled={!sessionId} icon={SquarePen} label="New chat" onPress={() => show(null)} />}
        subtitle={
          <View style={styles.status}>
            <StatusDot state={reachability} />
            <Text numberOfLines={1} style={styles.statusText}>{profile.alias}</Text>
          </View>
        }
        title={session?.title || 'New chat'}
      />
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <View style={[styles.notices, sides]}>
          {reachability === 'offline' ? (
            <Notice action="Try again" busy={refreshing} onAction={() => void actions.refresh()}>
              {`Not connected to ${profile.alias}. ${snapshot.sync.lastSyncAtMs ? `Last seen ${relativeTime(snapshot.sync.lastSyncAtMs)}.` : 'Check that it is on and that both are in the same network.'}`}
            </Notice>
          ) : null}
          {online && otherApprovals > 0 ? (
            <Notice action="Review" onAction={() => open('Activity')}>{otherApprovals === 1 ? 'One action waits for your answer.' : `${otherApprovals} actions wait for your answer.`}</Notice>
          ) : null}
        </View>

        {isNew ? (
          <Pressable accessible={false} onPress={Keyboard.dismiss} style={styles.start}>
            <Text style={styles.startTitle}>Ask away.</Text>
            <Text style={styles.startText}>{profile.mode === 'demo' ? 'This is the demo. The answers are prepared, and nothing leaves this phone.' : `${profile.alias} answers, with its own model, files and tools.`}</Text>
          </Pressable>
        ) : (
          <View style={styles.fill}>
            <FlatList
              ListFooterComponent={
                known === undefined && online && loadedId !== sessionId ? (
                  <ActivityIndicator color={colors.muted} style={styles.loading} />
                ) : known === undefined ? (
                  <Text style={styles.old}>This chat is not saved on this phone. It loads when the computer is connected.</Text>
                ) : freshness?.stale && !online && freshness.asOfMs ? (
                  <Text style={styles.old}>{`Saved copy from ${new Date(freshness.asOfMs).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}</Text>
                ) : null
              }
              ListHeaderComponent={reply ? <View style={styles.live}><Live online={online} reply={reply} /></View> : null}
              contentContainerStyle={[styles.messages, sides]}
              data={messages}
              inverted
              keyExtractor={(message) => message.id}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              maintainVisibleContentPosition={away ? { minIndexForVisible: 0 } : undefined}
              onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => setAway(event.nativeEvent.contentOffset.y > 240)}
              ref={listRef}
              renderItem={({ item }) => <Message message={item} onEdit={edit} onRetry={retry} />}
              scrollEventThrottle={64}
              style={styles.fill}
            />
            {away ? (
              <Pressable accessibilityLabel="Go to the newest message" accessibilityRole="button" onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })} style={styles.down}>
                <ArrowDown color={colors.ink} size={20} strokeWidth={2.1} />
              </Pressable>
            ) : null}
          </View>
        )}

        <View style={[styles.notices, sides]}>
          {problem ?? error ? (
            <Notice action="Close" onAction={() => { setProblem(null); clearError(); }} tone="bad">{problem ?? error}</Notice>
          ) : null}
          {online && heldPrompts > 0 ? (
            <Notice action="Send now" busy={sendingQueue} onAction={() => void sendHeld()}>{heldPrompts === 1 ? 'One message waits to be sent.' : `${heldPrompts} messages wait to be sent.`}</Notice>
          ) : null}
          {isNew && profile.mode === 'demo' ? (
            <View style={styles.prompts}>
              {DEMO_PROMPTS.map((prompt) => (
                <Pressable accessibilityRole="button" key={prompt} onPress={() => send(prompt)} style={({ pressed }) => [styles.promptChip, pressed && styles.pressed]}>
                  <Text style={styles.promptChipText}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
        {isNew ? <View style={styles.monkey}><Monkey sitting size={112} /></View> : null}
        {canChat ? (
          <Composer
            file={file}
            onAdd={() => { Keyboard.dismiss(); setAdding(true); }}
            onRemoveFile={() => setFile(null)}
            onSend={() => send(draft)}
            onStop={canStop ? () => void stop(reply.runId) : null}
            onText={setDraft}
            placeholder={isNew ? 'Message' : 'Reply'}
            stopping={stopping !== null && stopping === reply?.runId}
            text={draft}
          />
        ) : (
          <NoChat onSettings={() => open('Settings')} />
        )}
      </KeyboardAvoidingView>

      <Sheet onClose={() => setAdding(false)} title="Add" visible={adding}>
        <Group>
          <Row detail="Its text goes along with your message. Up to 64 KB." icon={FileText} onPress={() => void addFile()} title="Text file" />
        </Group>
        {profile.capabilities.includes('capture') ? (
          <>
            <Text style={styles.sheetText}>Save on the computer. The chat cannot see these yet.</Text>
            <Group>
              <Row icon={ImagePlus} onPress={() => capture('photo')} title="Photo" />
              <Row icon={Camera} onPress={() => capture('camera')} title="Camera" />
              <Row icon={Mic} onPress={() => capture('voice')} title="Voice note" />
              <Row icon={NotebookPen} onPress={() => capture('note')} title="Note" />
            </Group>
          </>
        ) : null}
      </Sheet>
    </Drawer>
  );
}

/** Stands in place of the composer when the pairing does not include chat,
 * which is so unless somebody ticked it on the computer. */
function NoChat({ onSettings }: { onSettings: () => void }) {
  const styles = useStyles();
  const sides = useSideSpace();
  const bottom = useBottomSpace(spacing.lg);
  return (
    <View style={[styles.noChat, sides, { paddingBottom: bottom }]}>
      <Text style={styles.noChatTitle}>This pairing does not include chat</Text>
      <Text style={styles.startText}>On the computer, open Settings, Background agents, Remote handoff. Tick “chat” under the mobile companion grants and create a new code. Then disconnect this phone and scan it.</Text>
      <Button label="Open settings" onPress={onSettings} tone="secondary" />
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  fill: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusText: { flexShrink: 1, color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 17 },
  notices: { width: '100%', maxWidth: maximumContentWidth, alignSelf: 'center', gap: spacing.sm, paddingBottom: spacing.sm },
  messages: { flexGrow: 1, justifyContent: 'flex-end', width: '100%', maxWidth: maximumContentWidth, alignSelf: 'center', gap: spacing.lg, paddingVertical: spacing.md },
  live: { paddingBottom: spacing.sm },
  loading: { paddingVertical: spacing.xl },
  old: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  down: { position: 'absolute', bottom: spacing.md, alignSelf: 'center', width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.raised, borderWidth: 1, borderColor: colors.lineStrong },
  start: { flex: 1, justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.xl },
  startTitle: { color: colors.ink, fontFamily: fonts.bold, fontSize: 36, lineHeight: 42, letterSpacing: -0.6 },
  startText: { color: colors.muted, fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, maxWidth: 420 },
  monkey: { alignItems: 'flex-end', paddingRight: spacing.xxl, width: '100%', maxWidth: maximumContentWidth, alignSelf: 'center', zIndex: 1 },
  prompts: { alignItems: 'flex-start', gap: spacing.sm },
  promptChip: { minHeight: 44, justifyContent: 'center', borderRadius: radius.round, borderWidth: 1, borderColor: colors.lineStrong, paddingHorizontal: spacing.lg },
  promptChipText: { color: colors.ink, fontFamily: fonts.medium, fontSize: 15 },
  pressed: { opacity: 0.6 },
  sheetText: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, paddingTop: spacing.xs },
  noChat: { gap: spacing.md, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.lg },
  noChatTitle: { color: colors.ink, fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 },
}));
