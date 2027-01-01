import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { configureLocalNotifications } from '../src/services/notifications';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
}));

const read = Notifications.getPermissionsAsync as jest.Mock;
const ask = Notifications.requestPermissionsAsync as jest.Mock;
const channel = Notifications.setNotificationChannelAsync as jest.Mock;

beforeEach(() => jest.resetAllMocks());
afterEach(() => jest.restoreAllMocks());

describe('the question about notifications on an iPhone', () => {
  it('comes without waiting for iOS to tell the settings', async () => {
    read.mockReturnValue(new Promise(() => undefined));
    ask.mockResolvedValue({ granted: true });
    void configureLocalNotifications();
    await Promise.resolve();
    expect(ask).toHaveBeenCalledTimes(1);
    // Reading them would hold up files and the keychain too.
    expect(read).not.toHaveBeenCalled();
  });

  it('tells what the person answered', async () => {
    ask.mockResolvedValueOnce({ granted: true }).mockResolvedValueOnce({ granted: false });
    await expect(configureLocalNotifications()).resolves.toBe(true);
    await expect(configureLocalNotifications()).resolves.toBe(false);
    expect(channel).not.toHaveBeenCalled();
  });
});

describe('the question about notifications on Android', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'));

  it('does not come again once it was allowed', async () => {
    read.mockResolvedValue({ granted: true });
    await expect(configureLocalNotifications()).resolves.toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(channel).toHaveBeenCalledTimes(1);
  });

  it('comes when it was not allowed yet', async () => {
    read.mockResolvedValue({ granted: false });
    ask.mockResolvedValue({ granted: false });
    await expect(configureLocalNotifications()).resolves.toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(channel).not.toHaveBeenCalled();
  });
});
