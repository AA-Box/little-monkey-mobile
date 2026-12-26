import * as FileSystem from 'expo-file-system/legacy';

/** Where the offline copies live. Names are made by the cache itself and never
 * contain anything that came from a node. */
export interface OfflineFiles {
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<string[]>;
  clear(): Promise<void>;
}

/** The app's cache directory: it survives a restart, is not part of a cloud or
 * device backup, and may be emptied by the system when storage runs out. The
 * web build has no such directory and therefore keeps nothing. */
function directory(): string | null {
  return FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}offline-reading/` : null;
}

export const expoOfflineFiles: OfflineFiles = {
  async read(name) {
    const root = directory();
    if (!root || !(await FileSystem.getInfoAsync(`${root}${name}`)).exists) return null;
    return FileSystem.readAsStringAsync(`${root}${name}`);
  },
  async write(name, text) {
    const root = directory();
    if (!root) throw new Error('This device has no place for offline copies.');
    await FileSystem.makeDirectoryAsync(root, { intermediates: true });
    await FileSystem.writeAsStringAsync(`${root}${name}`, text);
  },
  async remove(name) {
    const root = directory();
    if (root) await FileSystem.deleteAsync(`${root}${name}`, { idempotent: true });
  },
  async list() {
    const root = directory();
    if (!root || !(await FileSystem.getInfoAsync(root)).exists) return [];
    return FileSystem.readDirectoryAsync(root);
  },
  async clear() {
    const root = directory();
    if (root) await FileSystem.deleteAsync(root, { idempotent: true });
  },
};
