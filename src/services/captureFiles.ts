import * as FileSystem from 'expo-file-system/legacy';

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-96) || 'capture';
}

export async function persistCaptureFile(
  sourceUri: string,
  captureId: string,
  originalName: string,
): Promise<string> {
  if (!FileSystem.documentDirectory) {
    return sourceUri;
  }
  const directory = `${FileSystem.documentDirectory}captures/`;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}${safeName(captureId)}-${safeName(originalName)}`;
  if (sourceUri !== destination) {
    await FileSystem.copyAsync({ from: sourceUri, to: destination });
  }
  return destination;
}

export async function removeCaptureFile(uri: string | undefined): Promise<void> {
  if (!uri || !FileSystem.documentDirectory || !uri.startsWith(FileSystem.documentDirectory)) {
    return;
  }
  await FileSystem.deleteAsync(uri, { idempotent: true });
}
