import { ShieldQuestionMark } from 'lucide-react-native';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, radius, spacing } from '../design/tokens';
import { ApprovalDecision, ApprovalRequest } from '../domain/types';
import { explain, toolQuestion } from '../services/messages';
import { useApp } from '../state/AppProvider';
import { Button } from './components';

const RISK = {
  low: 'Low risk',
  medium: 'Can change something on the computer',
  high: 'High risk. Read it before you allow it.',
} as const satisfies Record<ApprovalRequest['risk'], string>;

/** An action that waits for a yes or a no. The answer counts for exactly the
 * operation that is shown: the computer compares its digest. */
export function ApprovalCard({ approval, from }: { approval: ApprovalRequest; from?: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { snapshot, actions } = useApp();
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);
  const [answered, setAnswered] = useState<ApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const allowed = snapshot.profile?.capabilities.includes('approve') ?? false;
  const online = snapshot.sync.reachability === 'online';

  async function decide(decision: ApprovalDecision) {
    setBusy(decision);
    setError(null);
    try {
      await actions.decideApproval(approval, decision);
      setAnswered(decision);
    } catch (cause) {
      setError(explain(cause, 'The answer did not arrive.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <ShieldQuestionMark color={colors.warn} size={21} strokeWidth={2} />
        <Text style={styles.title}>{toolQuestion(approval.title)}</Text>
      </View>
      {from ? <Text style={styles.muted}>{from}</Text> : null}
      {approval.detail ? <Text selectable style={styles.detail}>{approval.detail}</Text> : null}
      <Text style={[styles.muted, approval.risk === 'high' && { color: colors.bad }]}>{RISK[approval.risk]}</Text>
      {answered ? (
        <Text style={styles.title}>{answered === 'deny' ? 'Denied' : 'Allowed'}</Text>
      ) : allowed ? (
        <>
          <View style={styles.buttons}>
            <Button busy={busy === 'deny'} disabled={!online || busy !== null} fill label="Deny" onPress={() => void decide('deny')} tone="secondary" />
            <Button busy={busy === 'allow_once'} disabled={!online || busy !== null} fill label="Allow once" onPress={() => void decide('allow_once')} />
          </View>
          <Button busy={busy === 'allow_for_run'} disabled={!online || busy !== null} label="Allow until this run ends" onPress={() => void decide('allow_for_run')} tone="plain" />
        </>
      ) : (
        <Text style={styles.muted}>This phone may not answer. Do it on the computer.</Text>
      )}
      {!online ? <Text style={styles.muted}>Needs a connection to the computer.</Text> : null}
      {error ? <Text accessibilityRole="alert" style={[styles.muted, { color: colors.bad }]}>{error}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8} onPress={() => setOpen(!open)}>
        <Text style={[styles.muted, styles.more]}>{open ? 'Hide details' : 'Show exactly what it does'}</Text>
      </Pressable>
      {open ? <Text selectable style={styles.digest}>{`${approval.operation ? `${approval.operation}\n\n` : ''}${approval.title}\nSHA-256 ${approval.operationSha256}`}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  card: { gap: spacing.sm, borderRadius: radius.lg, backgroundColor: colors.warnSoft, padding: spacing.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flexShrink: 1, color: colors.ink, fontFamily: fonts.bold, fontSize: 17, lineHeight: 23 },
  muted: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  detail: { borderRadius: radius.sm, backgroundColor: colors.raised, color: colors.ink, fontFamily: fonts.mono, fontSize: 14, lineHeight: 20, padding: spacing.md, overflow: 'hidden' },
  buttons: { flexDirection: 'row', gap: spacing.sm, paddingTop: spacing.xs },
  more: { textDecorationLine: 'underline' },
  digest: { color: colors.muted, fontFamily: fonts.mono, fontSize: 12, lineHeight: 17 },
}));
