import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Camera, FilePlus2, ImagePlus, Mic, Square } from 'lucide-react-native';

import { colors, radius } from '../design/tokens';
import { CaptureDraft, CaptureKind } from '../domain/types';
import { persistCaptureFile } from '../services/captureFiles';
import { useApp } from '../state/AppProvider';
import { ActionButton, Badge, Card, Field, Header, InlineError, Screen, SectionTitle, uiStyles } from '../ui/components';

function captureId(): string {
  return `capture-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function extensionForMime(mime: string | undefined): string {
  if (mime === 'audio/m4a' || mime === 'audio/mp4') return 'm4a';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/heic') return 'heic';
  return 'jpg';
}

export function CaptureScreen() {
  const { snapshot, actions } = useApp();
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, directory: 'document' });
  const recorderState = useAudioRecorderState(recorder, 250);
  const canCapture = snapshot.profile?.capabilities.includes('capture') ?? false;
  const maxBytes = snapshot.profile?.scopes.max_artifact_bytes ?? 0;

  async function add(capture: CaptureDraft) {
    if (capture.sizeBytes && maxBytes > 0 && capture.sizeBytes > maxBytes) {
      throw new Error(`Capture is ${capture.sizeBytes.toLocaleString()} bytes; this pairing allows at most ${maxBytes.toLocaleString()} bytes.`);
    }
    await actions.addCapture(capture);
  }

  async function saveText() {
    const clean = text.trim();
    if (!clean) return;
    setBusy('text');
    setError(null);
    try {
      await add({
        id: captureId(),
        kind: 'text',
        title: title.trim() || clean.slice(0, 60),
        text: clean,
        sizeBytes: new TextEncoder().encode(clean).length,
        createdAtMs: Date.now(),
      });
      setTitle('');
      setText('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the text capture.');
    } finally {
      setBusy(null);
    }
  }

  async function addFileCapture(kind: CaptureKind, uri: string, name: string, mimeType?: string, knownSize?: number) {
    const id = captureId();
    const persisted = await persistCaptureFile(uri, id, name);
    let sizeBytes = knownSize;
    if (sizeBytes === undefined) {
      const info = await FileSystem.getInfoAsync(persisted);
      if (info.exists && typeof info.size === 'number') sizeBytes = info.size;
    }
    await add({
      id,
      kind,
      title: title.trim() || name,
      localUri: persisted,
      ...(mimeType ? { mimeType } : {}),
      ...(sizeBytes === undefined ? {} : { sizeBytes }),
      createdAtMs: Date.now(),
    });
    setTitle('');
  }

  async function pickImage(camera: boolean) {
    setBusy(camera ? 'camera' : 'image');
    setError(null);
    try {
      const result = camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      await addFileCapture(
        'image',
        asset.uri,
        asset.fileName ?? `image-${Date.now()}.${extensionForMime(asset.mimeType ?? undefined)}`,
        asset.mimeType ?? 'image/jpeg',
        asset.fileSize ?? undefined,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not capture the image.');
    } finally {
      setBusy(null);
    }
  }

  async function pickDocument() {
    setBusy('file');
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: '*/*' });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      await addFileCapture('file', asset.uri, asset.name, asset.mimeType, asset.size);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the selected document.');
    } finally {
      setBusy(null);
    }
  }

  async function toggleRecording() {
    setError(null);
    try {
      if (recorderState.isRecording) {
        setBusy('voice');
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) throw new Error('The recorder stopped without a file URI.');
        const name = `voice-${Date.now()}.m4a`;
        await addFileCapture('voice', uri, name, 'audio/mp4');
        setBusy(null);
        return;
      }
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error('Microphone permission was denied.');
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true, allowsBackgroundRecording: false });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (cause) {
      setBusy(null);
      setError(cause instanceof Error ? cause.message : 'Voice capture failed.');
    }
  }

  return (
    <Screen>
      <Header eyebrow="Offline-first input" title="Capture" subtitle="Save text, images, files, and voice notes locally. They stay queued until the paired node is reachable and rechecks the device capability." />

      {!canCapture ? (
        <Card tone="warning"><Text style={uiStyles.strong}>Capture is not in this device grant</Text><Text style={uiStyles.muted}>This client will not collect files or microphone input for a node that did not explicitly grant capture.</Text></Card>
      ) : null}

      <Card>
        <Field label="Optional title" value={title} onChangeText={setTitle} placeholder="What is this for?" />
        <Field label="Text note or queued prompt" multiline value={text} onChangeText={setText} placeholder="Capture an idea while offline…" />
        <ActionButton label="Save text capture" onPress={() => void saveText()} busy={busy === 'text'} disabled={!canCapture || !text.trim()} />
      </Card>

      <Card>
        <Text style={uiStyles.strong}>Media and files</Text>
        <Text style={uiStyles.caption}>Selected cache files are copied into the app document directory before entering the durable offline queue.</Text>
        <View style={uiStyles.row}>
          <ActionButton label="Photo library" tone="secondary" icon={<ImagePlus color={colors.text} size={18} />} onPress={() => void pickImage(false)} busy={busy === 'image'} disabled={!canCapture} />
          <ActionButton label="Camera" tone="secondary" icon={<Camera color={colors.text} size={18} />} onPress={() => void pickImage(true)} busy={busy === 'camera'} disabled={!canCapture} />
          <ActionButton label="Choose file" tone="secondary" icon={<FilePlus2 color={colors.text} size={18} />} onPress={() => void pickDocument()} busy={busy === 'file'} disabled={!canCapture} />
        </View>
      </Card>

      <Card tone={recorderState.isRecording ? 'danger' : 'normal'}>
        <View style={uiStyles.between}>
          <View style={uiStyles.row}><Mic color={recorderState.isRecording ? colors.danger : colors.primary} size={22} /><Text style={uiStyles.strong}>Voice note</Text></View>
          {recorderState.isRecording ? <Badge tone="danger">{Math.floor(recorderState.durationMillis / 1000)}s</Badge> : null}
        </View>
        <Text style={uiStyles.muted}>Recording is foreground-only and stored in the app document directory. It is not uploaded until queue policy passes.</Text>
        <ActionButton
          label={recorderState.isRecording ? 'Stop & queue recording' : 'Start recording'}
          tone={recorderState.isRecording ? 'danger' : 'secondary'}
          icon={recorderState.isRecording ? <Square color={colors.white} size={16} /> : <Mic color={colors.text} size={18} />}
          onPress={() => void toggleRecording()}
          busy={busy === 'voice'}
          disabled={!canCapture}
        />
      </Card>

      <SectionTitle>Saved on this device</SectionTitle>
      {snapshot.captures.length === 0 ? <Card><Text style={uiStyles.muted}>No captures yet.</Text></Card> : snapshot.captures.slice(0, 20).map((capture) => (
        <Card key={capture.id}>
          <View style={uiStyles.between}><Text style={uiStyles.strong}>{capture.title}</Text><Badge tone="neutral">{capture.kind}</Badge></View>
          {capture.kind === 'image' && capture.localUri ? <Image accessibilityLabel={capture.title} resizeMode="cover" source={{ uri: capture.localUri }} style={styles.preview} /> : null}
          {capture.text ? <Text numberOfLines={5} style={uiStyles.muted}>{capture.text}</Text> : null}
          <Text style={uiStyles.caption}>{capture.sizeBytes?.toLocaleString() ?? 'unknown'} bytes · {new Date(capture.createdAtMs).toLocaleString()}</Text>
        </Card>
      ))}

      <InlineError message={error} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', height: 180, borderRadius: radius.md, backgroundColor: colors.canvas },
});
