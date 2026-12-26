import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Device from 'expo-device';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { QrCode, ShieldCheck, Smartphone, X } from 'lucide-react-native';

import type { PairingInvitation } from '../domain/types';
import { colors, radius, spacing, typography } from '../design/tokens';
import { nativePinningAvailable } from '../protocol/nativeHttp';
import { parsePairingInvitation } from '../protocol/validation';
import { useApp } from '../state/AppProvider';
import { ActionButton, Card, Field, Header, InlineError, Screen, uiStyles } from '../ui/components';

export function PairingScreen() {
  const { actions, error: appError, clearError } = useApp();
  const [pairingCode, setPairingCode] = useState('');
  const [alias, setAlias] = useState('My Little Monkey node');
  const [deviceName, setDeviceName] = useState(Device.deviceName ?? 'Mobile controller');
  const [allowUnpinned, setAllowUnpinned] = useState(false);
  const [busy, setBusy] = useState<'demo' | 'remote' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const preview = useMemo(() => {
    if (!pairingCode.trim()) return null;
    try {
      return { invitation: parsePairingInvitation(pairingCode) };
    } catch (cause) {
      return { problem: cause instanceof Error ? cause.message : 'This is not a pairing code.' };
    }
  }, [pairingCode]);

  async function pairDemo() {
    setBusy('demo');
    setError(null);
    try {
      await actions.pairDemo();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open Demo mode.');
    } finally {
      setBusy(null);
    }
  }

  async function pairRemote() {
    setBusy('remote');
    setError(null);
    try {
      await actions.pairRemote({
        pairingCode,
        alias: alias.trim() || 'Little Monkey node',
        deviceName: deviceName.trim() || 'Mobile controller',
        allowUnpinnedDevelopmentTransport: allowUnpinned,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Pairing failed.');
    } finally {
      setBusy(null);
    }
  }

  async function openScanner() {
    setError(null);
    const granted = permission?.granted ? permission : await requestPermission();
    if (!granted.granted) {
      setError('Camera permission is required to scan a pairing code. You can paste the code instead.');
      return;
    }
    setScanning(true);
  }

  if (scanning) {
    return (
      <View style={styles.scannerScreen}>
        <CameraView
          active
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            setPairingCode(data);
            setScanning(false);
          }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.scannerOverlay}>
          <View style={styles.scanFrame} />
          <Text style={styles.scanText}>Point the camera at the pairing code shown by your desktop or homelab node.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close scanner" onPress={() => setScanning(false)} style={styles.closeScanner}>
            <X color={colors.white} size={24} />
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <Screen>
      <Header
        eyebrow="Private controller"
        title="Pair your node"
        subtitle="Your desktop or homelab remains the authority for models, tools, files, and provider credentials. This phone receives only the capabilities that you granted when you made the code."
      />

      <Card tone="protected">
        <View style={uiStyles.row}>
          <ShieldCheck color={colors.protected} size={24} />
          <Text style={uiStyles.strong}>Secrets stay on the node</Text>
        </View>
        <Text style={uiStyles.muted}>The one-time device secret is kept in SecureStore. Provider keys, model files, and workspace paths are never requested by this app.</Text>
      </Card>

      <Card>
        <View style={uiStyles.row}>
          <QrCode color={colors.primary} size={22} />
          <Text style={uiStyles.strong}>Pairing code from your node</Text>
        </View>
        <ActionButton label="Scan pairing code" tone="secondary" onPress={() => void openScanner()} />
        <Field
          label="Pairing code"
          hint="The short code beginning with littlemonkey://pair/, or the whole invitation as JSON. It works once and expires after a few minutes."
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          value={pairingCode}
          onChangeText={setPairingCode}
          placeholder="Paste the code shown where you pair a phone…"
        />
        {preview?.invitation ? <InvitationPreview invitation={preview.invitation} /> : null}
        <InlineError message={preview?.problem ?? null} />
        <Field label="Node label" value={alias} onChangeText={setAlias} />
        <Field label="This device" value={deviceName} onChangeText={setDeviceName} />
        {nativePinningAvailable ? null : (
          <View style={styles.switchRow}>
            <View style={styles.switchCopy}>
              <Text style={uiStyles.strong}>Trusted-LAN development transport</Text>
              <Text style={uiStyles.caption}>This build, such as Expo Go, cannot compare the certificate of the node with the one in the code. Without the switch it does not connect; with it, anyone on the network could answer in place of your node.</Text>
            </View>
            <Switch
              accessibilityLabel="Allow unpinned development transport"
              value={allowUnpinned}
              onValueChange={setAllowUnpinned}
              trackColor={{ false: colors.borderStrong, true: colors.warning }}
            />
          </View>
        )}
        <ActionButton
          label="Pair remote node"
          onPress={() => void pairRemote()}
          busy={busy === 'remote'}
          disabled={!preview?.invitation}
        />
      </Card>

      <Card>
        <View style={uiStyles.row}>
          <Smartphone color={colors.primary} size={22} />
          <Text style={uiStyles.strong}>Try the complete mobile flow</Text>
        </View>
        <Text style={uiStyles.muted}>Demo mode runs entirely on this device and includes chat, approvals, workflows, evidence, offline queueing, and notifications.</Text>
        <ActionButton label="Open Demo mode" tone="secondary" onPress={() => void pairDemo()} busy={busy === 'demo'} />
      </Card>

      <InlineError message={error} />
      {appError ? (
        <Pressable accessibilityRole="button" onPress={clearError}>
          <InlineError message={`${appError} Tap to dismiss.`} />
        </Pressable>
      ) : null}
    </Screen>
  );
}

/** What the code says, before anything is sent to the address in it. */
function InvitationPreview({ invitation }: { invitation: PairingInvitation }) {
  return (
    <View style={styles.preview}>
      <Text style={uiStyles.caption}>Connects to</Text>
      <Text selectable style={uiStyles.mono}>{invitation.runner_url}</Text>
      <Text style={uiStyles.caption}>Only if this certificate answers (SHA-256)</Text>
      <Text selectable style={uiStyles.mono}>{invitation.server_certificate_sha256}</Text>
      <Text style={uiStyles.caption}>Valid until {new Date(invitation.expires_at_ms).toLocaleTimeString()}</Text>
      <Text style={uiStyles.caption}>
        {invitation.grant
          ? `Allows: ${invitation.grant.capabilities.join(', ').replaceAll('_', ' ')}`
          : 'The node tells the phone what it may do when pairing completes. Settings lists it.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { gap: spacing.xs },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  switchCopy: { flex: 1, gap: spacing.xs },
  scannerScreen: { flex: 1, backgroundColor: colors.black },
  scannerOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: 'rgba(0,0,0,.35)' },
  scanFrame: { width: 250, height: 250, borderWidth: 3, borderColor: colors.primary, borderRadius: radius.lg },
  scanText: { marginTop: spacing.xl, maxWidth: 320, color: colors.white, fontFamily: typography.bold, fontSize: 16, lineHeight: 23, textAlign: 'center' },
  closeScanner: { position: 'absolute', top: 56, right: spacing.xl, minWidth: 48, minHeight: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,.65)' },
});
