import * as SecureStore from 'expo-secure-store';

export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export const expoSecretStore: SecretStore = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  remove: (key) => SecureStore.deleteItemAsync(key),
};

const deviceSecretKey = (deviceId: string) => `little-monkey.remote.${deviceId}.secret.v1`;

export class CredentialVault {
  constructor(private readonly store: SecretStore = expoSecretStore) {}

  saveDeviceSecret(deviceId: string, secret: string): Promise<void> {
    if (secret.length < 32) {
      throw new Error('Device secret is too short.');
    }
    return this.store.set(deviceSecretKey(deviceId), secret);
  }

  readDeviceSecret(deviceId: string): Promise<string | null> {
    return this.store.get(deviceSecretKey(deviceId));
  }

  removeDeviceSecret(deviceId: string): Promise<void> {
    return this.store.remove(deviceSecretKey(deviceId));
  }
}
