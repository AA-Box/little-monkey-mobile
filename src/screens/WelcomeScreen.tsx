import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Device from 'expo-device';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { ClipboardPaste, QrCode, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, maximumContentWidth, minimumTouchTarget, radius, spacing } from '../design/tokens';
import type { PairingInvitation } from '../domain/types';
import { nativePinningAvailable } from '../protocol/nativeHttp';
import { PAIRING_CODE_PREFIX, parsePairingInvitation } from '../protocol/validation';
import { explain } from '../services/messages';
import { useApp } from '../state/AppProvider';
import { BottomVeil, Button, Field, Group, Notice, Row } from '../ui/components';
import { useSideSpace } from '../ui/insets';
import { Monkey } from '../ui/Monkey';

/** Somebody without a pairing sees this: what the app is, and how to connect it. */
export function WelcomeScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const sides = useSideSpace(spacing.xl);
  const { actions, error: appError, clearError } = useApp();
  const [code, setCode] = useState('');
  const [pasting, setPasting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [alias, setAlias] = useState('My computer');
  const [deviceName, setDeviceName] = useState(Device.deviceName ?? 'My phone');
  const [allowUnpinned, setAllowUnpinned] = useState(false);
  const [busy, setBusy] = useState<'demo' | 'pair' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  const read = useMemo((): { invitation: PairingInvitation } | { problem: string } | null => {
    if (!code.trim()) return null;
    try {
      return { invitation: parsePairingInvitation(code) };
    } catch (cause) {
      return { problem: explain(cause, 'This is not a pairing code.') };
    }
  }, [code]);
  const invitation = read && 'invitation' in read ? read.invitation : null;
  const problem = read && 'problem' in read ? read.problem : null;

  const take = useCallback((text: string) => {
    setError(null);
    setCode(text);
    setScanning(false);
  }, []);

  // The camera app of the phone opens the code as a link. It is only shown:
  // nothing connects before somebody says so.
  useEffect(() => {
    const open = (url: string | null) => {
      if (url?.startsWith(PAIRING_CODE_PREFIX)) take(url);
    };
    void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', ({ url }) => open(url));
    return () => subscription.remove();
  }, [take]);

  useEffect(() => {
    if (!scanning && !code && !pasting) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (scanning) setScanning(false);
      else {
        setCode('');
        setPasting(false);
      }
      return true;
    });
    return () => subscription.remove();
  }, [code, pasting, scanning]);

  async function attempt(name: 'demo' | 'pair', operation: () => Promise<void>, fallback: string) {
    setBusy(name);
    setError(null);
    clearError();
    try {
      await operation();
    } catch (cause) {
      setError(explain(cause, fallback));
    } finally {
      setBusy(null);
    }
  }

  async function scan() {
    setError(null);
    const answer = permission?.granted ? permission : await requestPermission();
    if (answer.granted) setScanning(true);
    else setError('Little Monkey may not use the camera. Allow it in the settings of the phone, or paste the code.');
  }

  if (scanning) return <Scanner onClose={() => setScanning(false)} onCode={take} />;

  const shownError = error ?? appError;
  return (
    <View style={styles.page}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView
          contentContainerStyle={[styles.content, sides, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.xl }]}
          keyboardShouldPersistTaps="handled"
        >
          {invitation ? (
            <>
              <Text accessibilityRole="header" style={styles.title}>Connect to this computer?</Text>
              <Group>
                <Row title="Address" value={invitation.runner_url.replace('https://', '')} />
                <Row title="Code valid until" value={new Date(invitation.expires_at_ms).toLocaleTimeString([], { timeStyle: 'short' })} />
              </Group>
              <Field label="Name of the computer" onChangeText={setAlias} value={alias} />
              <Field label="Name of this phone" onChangeText={setDeviceName} value={deviceName} />
              {nativePinningAvailable ? null : (
                <View style={styles.unpinned}>
                  <View style={styles.fill}>
                    <Text style={styles.label}>Connect without checking the certificate</Text>
                    <Text style={styles.text}>This build, such as Expo Go, cannot do it. Somebody else in the network could then answer in place of your computer. Only for development.</Text>
                  </View>
                  <Switch accessibilityLabel="Connect without checking the certificate" onValueChange={setAllowUnpinned} thumbColor="#FFFFFF" trackColor={{ false: colors.lineStrong, true: colors.warn }} value={allowUnpinned} />
                </View>
              )}
              {shownError ? <Notice tone="bad">{shownError}</Notice> : null}
              <View style={styles.buttons}>
                <Button
                  busy={busy === 'pair'}
                  disabled={!nativePinningAvailable && !allowUnpinned}
                  label="Connect"
                  onPress={() => void attempt('pair', () => actions.pairRemote({ pairingCode: code, alias: alias.trim() || 'My computer', deviceName: deviceName.trim() || 'My phone', allowUnpinnedDevelopmentTransport: allowUnpinned }), 'The computer was not connected.')}
                />
                <Button disabled={busy !== null} label="Use another code" onPress={() => { setCode(''); setError(null); }} tone="plain" />
              </View>
            </>
          ) : (
            <>
              <View style={styles.monkey}><Monkey size={132} /></View>
              <Text accessibilityRole="header" style={styles.title}>Chat with the AI on your own computer</Text>
              <Text style={styles.text}>The model, your files and the tools stay there. This phone only shows the conversation, and asks you before something is changed.</Text>
              <View style={styles.how}>
                <Text style={styles.label}>On the computer</Text>
                <Text style={styles.text}>Open Little Monkey, then Settings, Background agents, Remote handoff. Tick “chat” under the mobile companion grants and create an invitation. It shows a code.</Text>
              </View>
              {shownError ? <Notice tone="bad">{shownError}</Notice> : null}
              {pasting ? (
                <>
                  <Field
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    label="Code"
                    multiline
                    onChangeText={setCode}
                    placeholder={`${PAIRING_CODE_PREFIX}…`}
                    value={code}
                  />
                  {problem ? <Notice tone="bad">{problem}</Notice> : null}
                </>
              ) : problem ? <Notice tone="bad">{problem}</Notice> : null}
              <View style={styles.buttons}>
                <Button icon={QrCode} label="Scan the code" onPress={() => void scan()} />
                {pasting ? null : <Button icon={ClipboardPaste} label="Paste the code" onPress={() => { setCode(''); setPasting(true); }} tone="secondary" />}
                <Button busy={busy === 'demo'} label="Look around in the demo" onPress={() => void attempt('demo', actions.pairDemo, 'The demo did not open.')} tone="plain" />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      <BottomVeil />
    </View>
  );
}

function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.scanner}>
      <StatusBar style="light" />
      <NavigationBar style="light" />
      <CameraView active barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => onCode(data)} style={StyleSheet.absoluteFill} />
      <View style={styles.frame} />
      <Text style={[styles.scanText, { bottom: insets.bottom + spacing.xxl }]}>Point the camera at the code on the screen of your computer.</Text>
      <Pressable accessibilityLabel="Close the camera" accessibilityRole="button" onPress={onClose} style={[styles.close, { top: insets.top + spacing.sm, right: insets.right + spacing.md }]}>
        <X color="#FFFFFF" size={24} />
      </Pressable>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.canvas },
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', gap: spacing.lg, width: '100%', maxWidth: maximumContentWidth, alignSelf: 'center' },
  monkey: { alignItems: 'flex-start' },
  title: { color: colors.ink, fontFamily: fonts.bold, fontSize: 31, lineHeight: 37, letterSpacing: -0.4 },
  text: { color: colors.muted, fontFamily: fonts.regular, fontSize: 16, lineHeight: 23 },
  how: { gap: spacing.xs, borderRadius: radius.lg, backgroundColor: colors.surface, padding: spacing.lg },
  label: { color: colors.ink, fontFamily: fonts.medium, fontSize: 16, lineHeight: 22 },
  buttons: { gap: spacing.sm, paddingTop: spacing.sm },
  unpinned: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  scanner: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000000' },
  frame: { width: 248, height: 248, borderRadius: radius.xl, borderWidth: 3, borderColor: '#FFFFFF' },
  scanText: { position: 'absolute', maxWidth: 300, color: '#FFFFFF', fontFamily: fonts.medium, fontSize: 17, lineHeight: 24, textAlign: 'center' },
  close: { position: 'absolute', width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radius.round, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.6)' },
}));
