import AsyncStorage from '@react-native-async-storage/async-storage';

export type AppearanceChoice = 'system' | 'light' | 'dark';

const APPEARANCE_KEY = 'little-monkey.mobile.appearance.v1';

export async function loadAppearance(): Promise<AppearanceChoice> {
  const saved = await AsyncStorage.getItem(APPEARANCE_KEY).catch(() => null);
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

export async function saveAppearance(choice: AppearanceChoice): Promise<void> {
  await AsyncStorage.setItem(APPEARANCE_KEY, choice);
}
