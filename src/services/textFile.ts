import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

/** About what a local model can read at once next to a question. */
const MOST_BYTES = 64 * 1024;

export interface TextFile {
  name: string;
  text: string;
}

/** Lets the person choose a file whose text goes along with a prompt. Null when
 * they choose none. */
export async function pickTextFile(): Promise<TextFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: '*/*' });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  if ((asset.size ?? 0) > MOST_BYTES) throw new Error(`${asset.name} is larger than 64 KB. Choose a smaller file, or save it as a capture.`);
  const text = await FileSystem.readAsStringAsync(asset.uri).catch(() => null);
  if (text === null || text.includes('\u0000') || text.includes('\uFFFD')) {
    throw new Error(`${asset.name} is not a text file. Pictures and other files can be saved as a capture, but the chat cannot read them yet.`);
  }
  return { name: asset.name, text };
}

/** The prompt with the file behind it, fenced so that the model sees where it
 * begins and ends. */
export function withTextFile(prompt: string, file: TextFile | null): string {
  if (!file) return prompt;
  const longest = Math.max(2, ...(file.text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${prompt}\n\n${file.name}:\n${fence}\n${file.text.trimEnd()}\n${fence}`.trim();
}
