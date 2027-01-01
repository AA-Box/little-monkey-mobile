import { act, render } from '@testing-library/react-native';
import { createElement } from 'react';
import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import type { AppSnapshot } from '../src/domain/types';
import { FetchHttpClient } from '../src/protocol/http';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { LocalStore } from '../src/storage/localStore';
import { pairedProfile } from './support/node';

jest.mock('expo-secure-store', () => ({ getItemAsync: async () => 's'.repeat(43) }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: () => undefined }));

/** What the phone says about its network. Only Android says by itself whether
 * the internet is there; on iOS the library would find out with a request. */
const phones = {
  ios: {
    connected: { type: 'wifi', isConnected: true, details: { isConnectionExpensive: false } },
    disconnected: { type: 'none', isConnected: false, details: null },
  },
  android: {
    connected: { type: 'wifi', isConnected: true, isInternetReachable: true, details: { isConnectionExpensive: false } },
    disconnected: { type: 'none', isConnected: false, isInternetReachable: false, details: null },
  },
};

describe.each(['ios', 'android'] as const)('the network on %s', (system) => {
  const phone = phones[system];
  let connected = true;
  let hosts: string[] = [];
  let snapshot: AppSnapshot;

  function Probe() {
    snapshot = useApp().snapshot;
    return null;
  }

  const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

  async function change(to: boolean) {
    connected = to;
    await act(async () => {
      DeviceEventEmitter.emit('netInfo.networkStatusDidChange', to ? phone.connected : phone.disconnected);
    });
    // Much less than the time after which the app tries again by itself.
    await pass(100);
  }

  beforeEach(async () => {
    jest.useFakeTimers();
    AppState.currentState = 'active';
    connected = true;
    hosts = [];
    jest.mocked(NativeModules.RNCNetInfo.getCurrentState).mockImplementation(
      async () => (connected ? phone.connected : phone.disconnected),
    );
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const host = String(input).split('/')[2] ?? '';
      hosts.push(host);
      if (!connected) throw new TypeError('Network request failed');
      return { status: host === 'node.example' ? 200 : 204, ok: true, text: async () => '{}' } as Response;
    });
    await new LocalStore().save({
      profile: pairedProfile(),
      sessions: [],
      messages: {},
      runs: [],
      approvals: [],
      workflows: [],
      captures: [],
      queue: [],
      audit: [],
      sync: { reachability: 'unknown', state: 'idle', message: 'Not paired' },
      freshness: { messagesAtMs: {} },
    });
    await render(createElement(
      AppProvider,
      // The app's own requests go through `fetch` too, so that none is missed.
      { httpClientFactory: () => new FetchHttpClient(true) },
      createElement(Probe),
    ));
    await change(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('is used for the paired computer and for nobody else', async () => {
    const atFirst = hosts.length;
    await pass(5 * 60_000);
    expect(hosts.length).toBeGreaterThan(atFirst);
    expect([...new Set(hosts)]).toEqual(['node.example']);
  });

  it('is noticed at once when it goes and when it comes back', async () => {
    expect(snapshot.sync.reachability).toBe('online');

    await change(false);
    expect(snapshot.sync).toMatchObject({ reachability: 'offline', message: 'Offline' });

    await change(true);
    expect(snapshot.sync.reachability).toBe('online');
    expect([...new Set(hosts)]).toEqual(['node.example']);
  });
});
