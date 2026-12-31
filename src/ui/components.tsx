import React, { PropsWithChildren, ReactNode, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronRight, LucideIcon } from 'lucide-react-native';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, maximumContentWidth, minimumTouchTarget, radius, spacing } from '../design/tokens';
import { useSideSpace } from './insets';

export function IconButton({ icon: Icon, label, onPress, disabled = false, mark = false }: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** A dot that says: there is something here. */
  mark?: boolean;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressedSurface, disabled && styles.disabled]}
    >
      <Icon color={colors.ink} size={23} strokeWidth={1.9} />
      {mark ? <View style={styles.mark} /> : null}
    </Pressable>
  );
}

/** Stands at the top edge and keeps clear of the status bar and the camera. */
export function TopBar({ left, title, subtitle, right }: {
  left: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.topBar, { paddingTop: insets.top + spacing.xs }, useSideSpace(spacing.xs)]}>
      <View style={styles.topBarSide}>{left}</View>
      <View style={styles.topBarMiddle}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.topBarTitle}>{title}</Text>
        {subtitle}
      </View>
      <View style={[styles.topBarSide, styles.topBarRight]}>{right}</View>
    </View>
  );
}

/** A page that opens from the menu. It scrolls behind the navigation bar, and
 * its last line can be scrolled clear of it. */
export function Page({ title, onBack, right, onRefresh, refreshing = false, children }: PropsWithChildren<{
  title: string;
  onBack: () => void;
  right?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
}>) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const sides = useSideSpace();
  return (
    <View style={styles.page}>
      <TopBar left={<IconButton icon={ArrowLeft} label="Back" onPress={onBack} />} title={title} right={right} />
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView
          contentContainerStyle={[styles.pageContent, sides, { paddingBottom: insets.bottom + spacing.xl }]}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl colors={[colors.coral]} onRefresh={onRefresh} refreshing={refreshing} tintColor={colors.muted} /> : undefined}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomVeil />
    </View>
  );
}

/** Keeps the buttons of the navigation bar readable above scrolling content.
 * The bar itself is transparent. */
export function BottomVeil() {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  if (bottom === 0) return null;
  return <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: bottom, backgroundColor: colors.veil }} />;
}

export function Section({ title, note, children }: PropsWithChildren<{ title?: string; note?: string }>) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      {title ? <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text> : null}
      {children}
      {note ? <Text style={styles.sectionNote}>{note}</Text> : null}
    </View>
  );
}

/** Rows that belong together, with a line between them. */
export function Group({ children }: PropsWithChildren) {
  const styles = useStyles();
  const rows = React.Children.toArray(children);
  return (
    <View style={styles.group}>
      {rows.map((row, index) => (
        <View key={index} style={index > 0 ? styles.groupLine : undefined}>{row}</View>
      ))}
    </View>
  );
}

export function Row({ icon: Icon, title, detail, value, valueTone = 'normal', onPress, right, tone = 'normal', lines = 1, disabled = false }: {
  icon?: LucideIcon;
  title: string;
  detail?: string;
  value?: string;
  valueTone?: 'normal' | 'bad' | 'warn' | 'good';
  onPress?: () => void;
  right?: ReactNode;
  tone?: 'normal' | 'bad';
  lines?: number;
  disabled?: boolean;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const words = { normal: colors.muted, bad: colors.bad, warn: colors.warn, good: colors.good };
  const content = (
    <>
      {Icon ? <Icon color={words[tone]} size={21} strokeWidth={1.9} /> : null}
      <View style={styles.rowText}>
        <Text numberOfLines={lines} style={[styles.rowTitle, tone === 'bad' && { color: colors.bad }]}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {value ? <Text numberOfLines={1} style={[styles.rowValue, { color: words[valueTone] }]}>{value}</Text> : null}
      {right ?? (onPress && tone !== 'bad' ? <ChevronRight color={colors.muted} size={18} /> : null)}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressedRow, disabled && styles.disabled]}
    >
      {content}
    </Pressable>
  );
}

export function Button({ label, onPress, tone = 'primary', icon: Icon, busy = false, disabled = false, fill = false }: {
  label: string;
  onPress: () => void;
  tone?: 'primary' | 'secondary' | 'bad' | 'plain';
  icon?: LucideIcon;
  busy?: boolean;
  disabled?: boolean;
  /** Takes its share of a row of buttons. */
  fill?: boolean;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const color = tone === 'primary' ? colors.onButton : tone === 'bad' ? colors.bad : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tone === 'primary' && styles.buttonPrimary,
        (tone === 'secondary' || tone === 'bad') && styles.buttonSecondary,
        fill && styles.fill,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      {busy ? <ActivityIndicator color={color} size="small" /> : Icon ? <Icon color={color} size={19} strokeWidth={2} /> : null}
      <Text numberOfLines={1} style={[styles.buttonText, { color }]}>{label}</Text>
    </Pressable>
  );
}

export function Notice({ children, tone = 'warn', action, busy = false, onAction }: PropsWithChildren<{
  tone?: 'warn' | 'bad' | 'quiet';
  action?: string;
  busy?: boolean;
  onAction?: () => void;
}>) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole={tone === 'bad' ? 'alert' : undefined}
      style={[styles.notice, { backgroundColor: tone === 'bad' ? colors.badSoft : tone === 'warn' ? colors.warnSoft : colors.surface }]}
    >
      <Text style={styles.noticeText}>{children}</Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" disabled={busy} hitSlop={12} onPress={onAction} style={({ pressed }) => [styles.noticeAction, pressed && styles.pressed]}>
          {busy ? <ActivityIndicator color={colors.ink} size="small" /> : <Text style={styles.noticeActionText}>{action}</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  const styles = useStyles();
  const { colors, dark } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        cursorColor={colors.coral}
        keyboardAppearance={dark ? 'dark' : 'light'}
        placeholderTextColor={colors.muted}
        selectionColor={colors.coral}
        {...props}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        style={[styles.input, props.multiline && styles.inputMultiline, focused && styles.inputFocused]}
      />
      {hint ? <Text style={styles.sectionNote}>{hint}</Text> : null}
    </View>
  );
}

/** A choice between a few things of which one always applies. */
export function Segments<T extends string>({ options, value, onChange, label }: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  const styles = useStyles();
  return (
    <View accessibilityLabel={label} accessibilityRole="radiogroup" style={styles.segments}>
      {options.map((option) => (
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ checked: option.value === value }}
          key={option.value}
          onPress={() => onChange(option.value)}
          style={[styles.segment, option.value === value && styles.segmentChosen]}
        >
          <Text style={[styles.segmentText, option.value === value && styles.segmentTextChosen]}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function StatusDot({ state }: { state: 'online' | 'offline' | 'unknown' }) {
  const { colors } = useTheme();
  const color = state === 'online' ? colors.good : state === 'offline' ? colors.warn : colors.muted;
  return <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />;
}

export function Empty({ title, detail }: { title: string; detail: string }) {
  const styles = useStyles();
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.rowDetail}>{detail}</Text>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  fill: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.canvas },
  pageContent: { flexGrow: 1, gap: spacing.xl, paddingTop: spacing.md, width: '100%', maxWidth: maximumContentWidth, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingBottom: spacing.xs, backgroundColor: colors.canvas },
  topBarSide: { minWidth: minimumTouchTarget + spacing.sm, flexDirection: 'row' },
  topBarRight: { justifyContent: 'flex-end' },
  topBarMiddle: { flex: 1, minHeight: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  topBarTitle: { color: colors.ink, fontFamily: fonts.bold, fontSize: 17, lineHeight: 22 },
  iconButton: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radius.round, alignItems: 'center', justifyContent: 'center' },
  mark: { position: 'absolute', top: 11, right: 11, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.coral, borderWidth: 1.5, borderColor: colors.canvas },
  pressedSurface: { backgroundColor: colors.surface },
  pressed: { opacity: 0.65 },
  pressedRow: { backgroundColor: colors.line },
  disabled: { opacity: 0.4 },
  section: { gap: spacing.sm },
  sectionTitle: { color: colors.ink, fontFamily: fonts.bold, fontSize: 16, lineHeight: 22 },
  sectionNote: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  group: { borderRadius: radius.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  groupLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineStrong },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: colors.ink, fontFamily: fonts.medium, fontSize: 16, lineHeight: 22 },
  rowDetail: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  rowValue: { maxWidth: '48%', fontFamily: fonts.regular, fontSize: 15 },
  button: { minHeight: minimumTouchTarget, borderRadius: radius.round, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg },
  buttonPrimary: { backgroundColor: colors.button },
  buttonSecondary: { borderWidth: 1, borderColor: colors.lineStrong },
  buttonText: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 16 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2 },
  noticeText: { flex: 1, color: colors.ink, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  noticeAction: { minWidth: 44, alignItems: 'flex-end' },
  noticeActionText: { color: colors.ink, fontFamily: fonts.bold, fontSize: 14 },
  field: { gap: spacing.sm },
  fieldLabel: { color: colors.ink, fontFamily: fonts.medium, fontSize: 15 },
  input: { minHeight: minimumTouchTarget, borderRadius: radius.md, borderWidth: 1, borderColor: colors.lineStrong, color: colors.ink, fontFamily: fonts.regular, fontSize: 16, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  inputFocused: { borderColor: colors.ink },
  inputMultiline: { minHeight: 112, textAlignVertical: 'top', paddingTop: spacing.md },
  segments: { flexDirection: 'row', borderRadius: radius.round, backgroundColor: colors.surface, padding: 4 },
  segment: { flex: 1, minHeight: 40, borderRadius: radius.round, alignItems: 'center', justifyContent: 'center' },
  segmentChosen: { backgroundColor: colors.button },
  segmentText: { color: colors.muted, fontFamily: fonts.medium, fontSize: 15 },
  segmentTextChosen: { color: colors.onButton },
  empty: { gap: spacing.xs, paddingVertical: spacing.md },
  emptyTitle: { color: colors.ink, fontFamily: fonts.medium, fontSize: 16, lineHeight: 22 },
}));
