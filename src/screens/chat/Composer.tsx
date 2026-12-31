import { ArrowUp, FileText, Plus, Square, X } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { themedStyles, useTheme } from '../../design/theme';
import { fonts, maximumContentWidth, minimumTouchTarget, radius, spacing } from '../../design/tokens';
import { TextFile } from '../../services/textFile';
import { useBottomSpace, useSideSpace } from '../../ui/insets';

export function Composer({ text, onText, file, onRemoveFile, onAdd, onSend, onStop, stopping, placeholder }: {
  text: string;
  onText: (text: string) => void;
  file: TextFile | null;
  onRemoveFile: () => void;
  onAdd: () => void;
  onSend: () => void;
  /** Given while the computer answers and this phone may stop it. */
  onStop: (() => void) | null;
  stopping: boolean;
  placeholder: string;
}) {
  const styles = useStyles();
  const { colors, dark } = useTheme();
  const bottom = useBottomSpace();
  const sides = useSideSpace(spacing.md);
  const empty = !text.trim() && !file;
  return (
    <View style={[styles.place, sides, { paddingBottom: bottom }]}>
      <View style={styles.box}>
        {file ? (
          <View style={styles.file}>
            <FileText color={colors.muted} size={18} strokeWidth={1.9} />
            <Text numberOfLines={1} style={styles.fileName}>{file.name}</Text>
            <Pressable accessibilityLabel={`Remove ${file.name}`} accessibilityRole="button" hitSlop={12} onPress={onRemoveFile}>
              <X color={colors.muted} size={18} />
            </Pressable>
          </View>
        ) : null}
        <TextInput
          accessibilityLabel="Message"
          cursorColor={colors.coral}
          keyboardAppearance={dark ? 'dark' : 'light'}
          multiline
          onChangeText={onText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          selectionColor={colors.coral}
          style={styles.input}
          value={text}
        />
        <View style={styles.tools}>
          <Pressable accessibilityLabel="Add" accessibilityRole="button" onPress={onAdd} style={({ pressed }) => [styles.add, pressed && styles.pressed]}>
            <Plus color={colors.ink} size={24} strokeWidth={1.9} />
          </Pressable>
          {empty && onStop ? (
            <Pressable
              accessibilityLabel="Stop"
              accessibilityRole="button"
              disabled={stopping}
              onPress={onStop}
              style={({ pressed }) => [styles.send, { backgroundColor: colors.button }, pressed && styles.pressed]}
            >
              {stopping ? <ActivityIndicator color={colors.onButton} size="small" /> : <Square color={colors.onButton} fill={colors.onButton} size={14} />}
            </Pressable>
          ) : (
            <Pressable
              accessibilityLabel="Send"
              accessibilityRole="button"
              accessibilityState={{ disabled: empty }}
              disabled={empty}
              onPress={onSend}
              style={({ pressed }) => [styles.send, empty ? { backgroundColor: colors.line } : { backgroundColor: colors.coral }, pressed && styles.pressed]}
            >
              <ArrowUp color={empty ? colors.muted : colors.onCoral} size={23} strokeWidth={2.4} />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  place: { width: '100%', maxWidth: maximumContentWidth + spacing.xl, alignSelf: 'center', backgroundColor: colors.canvas },
  box: { borderRadius: radius.xl, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.raised },
  file: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '92%', gap: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surface, marginTop: spacing.md, marginHorizontal: spacing.md, paddingHorizontal: spacing.md, minHeight: 40 },
  fileName: { flexShrink: 1, color: colors.ink, fontFamily: fonts.medium, fontSize: 14 },
  input: { maxHeight: 168, minHeight: 48, color: colors.ink, fontFamily: fonts.regular, fontSize: 17, lineHeight: 24, paddingHorizontal: spacing.lg, paddingTop: 14, paddingBottom: spacing.xs, textAlignVertical: 'top' },
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xs, paddingBottom: spacing.xs },
  add: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radius.round, alignItems: 'center', justifyContent: 'center' },
  send: { width: 42, height: 42, borderRadius: radius.round, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs },
  pressed: { opacity: 0.65 },
}));
