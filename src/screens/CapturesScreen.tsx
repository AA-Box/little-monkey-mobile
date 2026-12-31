import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as DocumentPicker from 'expo-document-picker';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { Camera, File, FilePlus2, ImagePlus, LucideIcon, Mic, NotebookPen, Square, Workflow } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, spacing } from '../design/tokens';
import { CaptureDraft, CaptureKind, QueueItem } from '../domain/types';
import type { RootStack } from '../navigation/RootNavigator';
import { persistCaptureFile } from '../services/captureFiles';
import { explain } from '../services/messages';
import { relativeTime } from '../services/offlineState';
import { useApp } from '../state/AppProvider';
import { Button, Empty, Field, Group, Notice, Page, Row, Section } from '../ui/components';

export type CaptureStart = 'photo' | 'camera' | 'file' | 'voice' | 'note';

const ICONS: Record<CaptureKind, LucideIcon> = { text: NotebookPen, image: ImagePlus, file: File, voice: Mic };
/** Good enough to read a page in a picture, and far below the usual limit of a pairing. */
const PHOTO_QUALITY = 0.8;

function captureId(): string {
  return `capture-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function extensionForMime(mime: string | undefined): string {
  if (mime === 'image/png') return 'png';
  return mime === 'image/heic' ? 'heic' : 'jpg';
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CapturesScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Captures'>) {
  const styles = useStyles();
  const { snapshot, actions } = useApp();
  const [text, setText] = useState('');
  const [writing, setWriting] = useState(route.params?.start === 'note');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, directory: 'document' });
  const recording = useAudioRecorderState(recorder, 250);
  const maxBytes = snapshot.profile?.scopes.max_artifact_bytes ?? 0;
  const online = snapshot.sync.reachability === 'online';
  const waiting = snapshot.queue.filter((item) => item.payload.kind !== 'chat');
  const waitingCaptures = new Set(waiting.flatMap((item) => (item.payload.kind === 'capture' ? [item.payload.capture.id] : [])));
  const saved = snapshot.captures.filter((capture) => !waitingCaptures.has(capture.id));

  const attempt = useCallback(async (name: string, operation: () => Promise<void>, fallback: string) => {
    setBusy(name);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError(explain(cause, fallback));
    } finally {
      setBusy(null);
    }
  }, []);

  const add = useCallback(
    async (capture: CaptureDraft) => {
      if (capture.sizeBytes && maxBytes > 0 && capture.sizeBytes > maxBytes) {
        throw new Error(`This is ${megabytes(capture.sizeBytes)}. The pairing allows ${megabytes(maxBytes)}.`);
      }
      await actions.addCapture(capture);
    },
    [actions, maxBytes],
  );

  const addFile = useCallback(
    async (kind: CaptureKind, uri: string, name: string, mimeType?: string, knownSize?: number) => {
      const id = captureId();
      const localUri = await persistCaptureFile(uri, id, name);
      const info = knownSize === undefined ? await FileSystem.getInfoAsync(localUri) : null;
      const sizeBytes = knownSize ?? (info?.exists ? info.size : undefined);
      await add({
        id,
        kind,
        title: name,
        localUri,
        ...(mimeType ? { mimeType } : {}),
        ...(sizeBytes === undefined ? {} : { sizeBytes }),
        createdAtMs: Date.now(),
      });
    },
    [add],
  );

  const pickImage = useCallback(
    (camera: boolean) =>
      attempt(camera ? 'camera' : 'photo', async () => {
        if (camera) {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!permission.granted) throw new Error('Little Monkey may not use the camera. Allow it in the settings of the phone.');
        }
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: false, quality: PHOTO_QUALITY };
        const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
        const asset = result.canceled ? undefined : result.assets[0];
        if (!asset) return;
        // Its size is read from the file: what the picker says can be that of
        // the picture before it was made smaller, and the computer compares it.
        await addFile('image', asset.uri, asset.fileName ?? `Photo ${new Date().toLocaleString()}.${extensionForMime(asset.mimeType)}`, asset.mimeType ?? 'image/jpeg');
      }, 'The picture was not saved.'),
    [addFile, attempt],
  );

  const pickDocument = useCallback(
    () =>
      attempt('file', async () => {
        const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: '*/*' });
        const asset = result.canceled ? undefined : result.assets[0];
        if (asset) await addFile('file', asset.uri, asset.name, asset.mimeType);
      }, 'The file was not saved.'),
    [addFile, attempt],
  );

  const record = useCallback(
    () =>
      attempt('voice', async () => {
        const permission = await AudioModule.requestRecordingPermissionsAsync();
        if (!permission.granted) throw new Error('Little Monkey may not use the microphone. Allow it in the settings of the phone.');
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true, allowsBackgroundRecording: false });
        await recorder.prepareToRecordAsync();
        recorder.record();
      }, 'The recording did not start.'),
    [attempt, recorder],
  );

  const stopRecording = () =>
    attempt('voice', async () => {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (!recorder.uri) throw new Error('The recording is empty.');
      await addFile('voice', recorder.uri, `Voice note ${new Date().toLocaleString()}.m4a`, 'audio/mp4');
    }, 'The recording was not saved.');

  const saveNote = () =>
    attempt('note', async () => {
      const clean = text.trim();
      await add({ id: captureId(), kind: 'text', title: clean.split('\n')[0]!.slice(0, 80), text: clean, sizeBytes: new TextEncoder().encode(clean).length, createdAtMs: Date.now() });
      setText('');
      setWriting(false);
    }, 'The note was not saved.');

  // Somebody chose the kind in the chat already.
  const start = useRef(route.params?.start);
  useEffect(() => {
    const kind = start.current;
    start.current = undefined;
    if (kind === 'photo' || kind === 'camera') void pickImage(kind === 'camera');
    else if (kind === 'file') void pickDocument();
    else if (kind === 'voice') void record();
  }, [pickDocument, pickImage, record]);

  return (
    <Page onBack={navigation.goBack} title="Captures">
      <Text style={styles.text}>Notes, pictures and files that you save on the computer. The chat cannot see them yet.</Text>
      {error ? <Notice action="Close" onAction={() => setError(null)} tone="bad">{error}</Notice> : null}

      {recording.isRecording ? (
        <View style={styles.recording}>
          <Text style={styles.time}>{`${Math.floor(recording.durationMillis / 60_000)}:${String(Math.floor(recording.durationMillis / 1000) % 60).padStart(2, '0')}`}</Text>
          <Button busy={busy === 'voice'} icon={Square} label="Stop and save" onPress={() => void stopRecording()} />
        </View>
      ) : writing ? (
        <View style={styles.note}>
          <Field autoFocus label="Note" multiline onChangeText={setText} value={text} />
          <View style={styles.buttons}>
            <Button fill label="Cancel" onPress={() => setWriting(false)} tone="secondary" />
            <Button busy={busy === 'note'} disabled={!text.trim()} fill label="Save" onPress={() => void saveNote()} />
          </View>
        </View>
      ) : (
        <Group>
          <Row disabled={busy !== null} icon={NotebookPen} onPress={() => setWriting(true)} title="Write a note" />
          <Row disabled={busy !== null} icon={Camera} onPress={() => void pickImage(true)} title="Take a picture" />
          <Row disabled={busy !== null} icon={ImagePlus} onPress={() => void pickImage(false)} title="Choose a picture" />
          <Row disabled={busy !== null} icon={FilePlus2} onPress={() => void pickDocument()} title="Choose a file" />
          <Row disabled={busy !== null} icon={Mic} onPress={() => void record()} title="Record a voice note" />
        </Group>
      )}

      {waiting.length > 0 ? (
        <Section
          note={online ? 'These did not reach the computer. They are sent when you say so.' : 'Kept on this phone. When the computer is back, you decide when they are sent.'}
          title="Not on the computer yet"
        >
          <Group>{waiting.map((item) => <Waiting item={item} key={item.id} onRemove={() => actions.removeQueueItem(item.id)} workflow={item.payload.kind === 'workflow' ? snapshot.workflows.find((workflow) => item.payload.kind === 'workflow' && workflow.id === item.payload.workflowId)?.name : undefined} />)}</Group>
          <Button busy={busy === 'sync'} disabled={!online} label="Send now" onPress={() => void attempt('sync', actions.syncNow, 'They were not sent.')} />
        </Section>
      ) : null}

      {saved.length > 0 ? (
        <Section title="Saved on the computer">
          <Group>
            {saved.slice(0, 30).map((capture) => (
              <Row detail={relativeTime(capture.createdAtMs)} icon={ICONS[capture.kind]} key={capture.id} title={capture.title} />
            ))}
          </Group>
        </Section>
      ) : waiting.length === 0 ? (
        <Empty detail="What you save appears here, also while the computer is off." title="Nothing saved yet" />
      ) : null}
    </Page>
  );
}

function Waiting({ item, workflow, onRemove }: { item: QueueItem; workflow: string | undefined; onRemove: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { payload } = item;
  const title = payload.kind === 'capture' ? payload.capture.title : payload.kind === 'workflow' ? `Start ${workflow ?? payload.workflowId}` : payload.text;
  return (
    <Row
      detail={item.lastError ? explain(item.lastError) : relativeTime(item.createdAtMs)}
      icon={payload.kind === 'capture' ? ICONS[payload.capture.kind] : Workflow}
      right={
        <Pressable accessibilityLabel={`Remove ${title}`} accessibilityRole="button" hitSlop={10} onPress={onRemove}>
          <Text style={[styles.remove, { color: colors.bad }]}>Remove</Text>
        </Pressable>
      }
      title={title}
    />
  );
}

const useStyles = themedStyles((colors) => ({
  text: { color: colors.muted, fontFamily: fonts.regular, fontSize: 16, lineHeight: 23 },
  recording: { alignItems: 'center', gap: spacing.lg, paddingVertical: spacing.xl },
  time: { color: colors.ink, fontFamily: fonts.bold, fontSize: 48, lineHeight: 56, fontVariant: ['tabular-nums'] },
  note: { gap: spacing.md },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  remove: { fontFamily: fonts.medium, fontSize: 15 },
}));
