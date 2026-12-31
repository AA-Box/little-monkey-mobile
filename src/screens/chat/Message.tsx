import { Check, Share2, X } from 'lucide-react-native';
import React, { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, Share, Text, View } from 'react-native';

import { themedStyles, useTheme } from '../../design/theme';
import { fonts, radius, spacing } from '../../design/tokens';
import { ChatMessage } from '../../domain/types';
import { LiveReply } from '../../services/chatRun';
import { toolLabel } from '../../services/messages';
import { ApprovalCard } from '../../ui/ApprovalCard';
import { CopyButton, Markdown } from '../../ui/Markdown';

/** A longer prompt is folded, such as one with a file. */
const FOLDED_LINES = 12;
const FOLDED_CHARACTERS = 600;
const STEPS_SHOWN = 4;

export const Message = memo(function Message({ message, onEdit, onRetry }: {
  message: ChatMessage;
  onEdit: (message: ChatMessage) => void;
  onRetry: (message: ChatMessage) => void;
}) {
  const styles = useStyles();
  if (message.role === 'system') return <Text selectable style={styles.note}>{message.text}</Text>;
  if (message.role === 'assistant') {
    return (
      <View style={styles.answer}>
        <Markdown text={message.text} />
        <AnswerTools text={message.text} />
      </View>
    );
  }
  return <Prompt message={message} onEdit={onEdit} onRetry={onRetry} />;
});

function AnswerTools({ text }: { text: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={styles.answerTools}>
      <CopyButton label="Copy answer" text={text} />
      <Pressable accessibilityLabel="Share answer" accessibilityRole="button" onPress={() => void Share.share({ message: text }).catch(() => undefined)} style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
        <Share2 color={colors.muted} size={17} strokeWidth={1.9} />
      </Pressable>
    </View>
  );
}

function Prompt({ message, onEdit, onRetry }: {
  message: ChatMessage;
  onEdit: (message: ChatMessage) => void;
  onRetry: (message: ChatMessage) => void;
}) {
  const styles = useStyles();
  const long = message.text.length > FOLDED_CHARACTERS || message.text.split('\n').length > FOLDED_LINES;
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.prompt}>
      <View style={[styles.bubble, message.delivery !== 'sent' && message.delivery !== 'sending' && styles.bubbleWaiting]}>
        <Text numberOfLines={long && !open ? FOLDED_LINES : undefined} selectable style={styles.promptText}>{message.text}</Text>
        {long ? (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setOpen(!open)}><Text style={styles.link}>{open ? 'Show less' : 'Show all'}</Text></Pressable>
        ) : null}
      </View>
      {message.delivery === 'sending' ? <Text style={styles.delivery}>Sending</Text> : null}
      {message.delivery === 'queued' || message.delivery === 'failed' ? (
        <View style={styles.deliveryRow}>
          <Text style={[styles.delivery, message.delivery === 'failed' && styles.bad]}>{message.delivery === 'failed' ? 'Not sent' : 'Waits until you send it'}</Text>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => onEdit(message)}><Text style={styles.link}>Edit</Text></Pressable>
          {message.delivery === 'failed' ? <Pressable accessibilityRole="button" hitSlop={10} onPress={() => onRetry(message)}><Text style={styles.link}>Try again</Text></Pressable> : null}
        </View>
      ) : null}
    </View>
  );
}

/** What the computer is doing for the last prompt. */
export function Live({ reply, online }: { reply: LiveReply; online: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const steps = reply.steps.slice(-STEPS_SHOWN);
  const busy = !reply.approval && reply.steps.at(-1)?.state !== 'running';
  return (
    <View accessibilityLiveRegion="polite" style={styles.answer}>
      {steps.length > 0 ? (
        <View style={styles.steps}>
          {reply.steps.length > steps.length ? <Text style={styles.delivery}>{reply.steps.length - steps.length} earlier steps</Text> : null}
          {steps.map((step) => (
            <View key={step.id} style={styles.step}>
              {step.state === 'done' ? <Check color={colors.good} size={16} strokeWidth={2.4} /> : step.state === 'failed' ? <X color={colors.bad} size={16} strokeWidth={2.4} /> : <ActivityIndicator color={colors.muted} size={14} />}
              <Text style={styles.stepText}>{toolLabel(step.tool)}</Text>
              <Text numberOfLines={1} style={styles.stepDetail}>{step.detail}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {reply.text ? <Markdown text={reply.text} /> : null}
      {reply.approval ? <ApprovalCard approval={reply.approval} key={reply.approval.requestId} /> : null}
      {!online ? (
        <Text style={styles.note}>The answer appears here when the computer is connected again.</Text>
      ) : busy ? (
        <Working label={reply.text ? null : reply.state === 'waiting' ? 'Waiting for the computer' : 'Thinking'} />
      ) : null}
    </View>
  );
}

function Working({ label }: { label: string | null }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [beat] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const half = (toValue: number) => Animated.timing(beat, { toValue, duration: 620, easing: Easing.inOut(Easing.quad), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    loop.start();
    return () => loop.stop();
  }, [beat]);
  return (
    <View accessibilityLabel={label ?? 'Writing'} style={styles.working}>
      <Animated.View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: colors.coral, opacity: beat.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }), transform: [{ scale: beat.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1] }) }] }} />
      {label ? <Text style={styles.delivery}>{label}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  answer: { gap: spacing.md, paddingBottom: spacing.xs },
  answerTools: { flexDirection: 'row', marginLeft: -spacing.md, marginTop: -spacing.sm },
  tool: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  note: { color: colors.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  prompt: { alignItems: 'flex-end', gap: spacing.xs, paddingTop: spacing.sm },
  bubble: { maxWidth: '86%', gap: spacing.xs, borderRadius: radius.lg, borderBottomRightRadius: 6, backgroundColor: colors.bubble, paddingHorizontal: spacing.lg, paddingVertical: 11 },
  bubbleWaiting: { backgroundColor: colors.surface },
  promptText: { color: colors.ink, fontFamily: fonts.regular, fontSize: 16.5, lineHeight: 24 },
  delivery: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  deliveryRow: { flexDirection: 'row', gap: spacing.lg },
  bad: { color: colors.bad },
  link: { color: colors.ink, fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, textDecorationLine: 'underline' },
  steps: { gap: spacing.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepText: { color: colors.ink, fontFamily: fonts.medium, fontSize: 15, lineHeight: 21 },
  stepDetail: { flex: 1, color: colors.muted, fontFamily: fonts.mono, fontSize: 13, lineHeight: 21 },
  working: { minHeight: 24, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));
