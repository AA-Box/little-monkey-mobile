import React, { PropsWithChildren, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CloudOff } from 'lucide-react-native';
import { colors, minimumTouchTarget, radius, spacing, typography } from '../design/tokens';
import { SyncSnapshot } from '../domain/types';
import { staleLabel, ViewFreshness } from '../services/offlineState';

export function Screen({ children, scroll = true }: PropsWithChildren<{ scroll?: boolean }>) {
  const content = <View style={styles.screenContent}>{children}</View>;
  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {scroll ? <ScrollView contentContainerStyle={styles.scrollContent}>{content}</ScrollView> : content}
    </SafeAreaView>
  );
}

export function Header({ eyebrow, title, subtitle }: { eyebrow?: string; title: string; subtitle?: string }) {
  return (
    <View style={styles.header}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export function Card({ children, tone = 'normal', style }: PropsWithChildren<{
  tone?: 'normal' | 'protected' | 'warning' | 'danger';
  style?: StyleProp<ViewStyle>;
}>) {
  return <View style={[styles.card, tone === 'protected' && styles.cardProtected, tone === 'warning' && styles.cardWarning, tone === 'danger' && styles.cardDanger, style]}>{children}</View>;
}

export function SectionTitle({ children, aside }: PropsWithChildren<{ aside?: ReactNode }>) {
  return (
    <View style={styles.sectionTitleRow}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{children}</Text>
      {aside}
    </View>
  );
}

export function Badge({ children, tone = 'neutral' }: PropsWithChildren<{
  tone?: 'neutral' | 'protected' | 'warning' | 'danger' | 'primary';
}>) {
  return (
    <View style={[styles.badge, tone === 'protected' && styles.badgeProtected, tone === 'warning' && styles.badgeWarning, tone === 'danger' && styles.badgeDanger, tone === 'primary' && styles.badgePrimary]}>
      <Text style={styles.badgeText}>{children}</Text>
    </View>
  );
}

export function ActionButton({
  label,
  onPress,
  disabled = false,
  busy = false,
  tone = 'primary',
  icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tone === 'secondary' && styles.buttonSecondary,
        tone === 'danger' && styles.buttonDanger,
        tone === 'ghost' && styles.buttonGhost,
        pressed && styles.buttonPressed,
        (disabled || busy) && styles.buttonDisabled,
      ]}
    >
      {busy ? <ActivityIndicator color={colors.white} size="small" /> : icon}
      <Text style={[styles.buttonText, tone === 'ghost' && styles.buttonGhostText]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        style={[styles.input, props.multiline && styles.inputMultiline]}
        {...props}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View accessibilityRole="alert" style={styles.errorBox}>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <Card>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyDetail}>{detail}</Text>
    </Card>
  );
}

/** Stands above everything that is not current: that it is a saved copy, from
 * when, and why. Draws nothing while the view is current. */
export function StaleNotice({ view, reachability, detail }: {
  view: ViewFreshness;
  reachability: SyncSnapshot['reachability'];
  detail?: string;
}) {
  const label = staleLabel(view, reachability);
  if (!label) return null;
  return (
    <View accessible style={styles.staleBox}>
      <CloudOff color={colors.warning} size={17} />
      <Text style={styles.staleText}>{detail ? `${label} ${detail}` : label}</Text>
    </View>
  );
}

export const uiStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  body: { color: colors.text, fontFamily: typography.regular, fontSize: 16, lineHeight: 23 },
  muted: { color: colors.textMuted, fontFamily: typography.regular, fontSize: 14, lineHeight: 20 },
  caption: { color: colors.textMuted, fontFamily: typography.regular, fontSize: 12, lineHeight: 17 },
  strong: { color: colors.text, fontFamily: typography.bold, fontSize: 16 },
  mono: { color: colors.text, fontFamily: 'monospace', fontSize: 12, lineHeight: 17 },
  gap: { gap: spacing.md },
});

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.canvas },
  scrollContent: { flexGrow: 1 },
  screenContent: { flex: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  header: { paddingTop: spacing.md, gap: spacing.xs },
  eyebrow: { color: colors.primary, fontFamily: typography.bold, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase' },
  title: { color: colors.text, fontFamily: typography.bold, fontSize: 30, lineHeight: 36 },
  subtitle: { color: colors.textMuted, fontFamily: typography.regular, fontSize: 15, lineHeight: 22 },
  card: { gap: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, backgroundColor: colors.surface, padding: spacing.lg },
  cardProtected: { borderColor: colors.protected, backgroundColor: colors.protectedMuted },
  cardWarning: { borderColor: colors.warning, backgroundColor: colors.warningMuted },
  cardDanger: { borderColor: colors.danger, backgroundColor: colors.dangerMuted },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sectionTitle: { color: colors.text, fontFamily: typography.bold, fontSize: 19, lineHeight: 24 },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceRaised, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  badgeProtected: { borderColor: colors.protected, backgroundColor: colors.protectedMuted },
  badgeWarning: { borderColor: colors.warning, backgroundColor: colors.warningMuted },
  badgeDanger: { borderColor: colors.danger, backgroundColor: colors.dangerMuted },
  badgePrimary: { borderColor: colors.primary, backgroundColor: '#16375A' },
  badgeText: { color: colors.text, fontFamily: typography.bold, fontSize: 12 },
  button: { minHeight: minimumTouchTarget, borderRadius: radius.md, backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  buttonSecondary: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.borderStrong },
  buttonDanger: { backgroundColor: colors.danger },
  buttonGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  buttonPressed: { opacity: 0.78 },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: colors.white, fontFamily: typography.bold, fontSize: 15 },
  buttonGhostText: { color: colors.text },
  field: { gap: spacing.xs },
  label: { color: colors.text, fontFamily: typography.bold, fontSize: 14 },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.canvas, color: colors.text, fontFamily: typography.regular, fontSize: 16, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  inputMultiline: { minHeight: 104, textAlignVertical: 'top' },
  hint: { color: colors.textMuted, fontFamily: typography.regular, fontSize: 12, lineHeight: 17 },
  errorBox: { borderWidth: 1, borderColor: colors.danger, borderRadius: radius.md, backgroundColor: colors.dangerMuted, padding: spacing.md },
  errorText: { color: colors.text, fontFamily: typography.regular, fontSize: 14, lineHeight: 20 },
  staleBox: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.warning, borderRadius: radius.md, backgroundColor: colors.warningMuted, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  staleText: { flex: 1, color: colors.text, fontFamily: typography.regular, fontSize: 13, lineHeight: 18 },
  emptyTitle: { color: colors.text, fontFamily: typography.bold, fontSize: 16 },
  emptyDetail: { color: colors.textMuted, fontFamily: typography.regular, fontSize: 14, lineHeight: 20 },
});
