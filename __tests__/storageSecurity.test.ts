import { LocalStore, type OrdinaryStore } from '../src/storage/localStore';
import { assertSafeForOrdinaryStorage } from '../src/storage/securityPolicy';
import type { AppSnapshot } from '../src/domain/types';

const emptySnapshot: AppSnapshot = {
  profile: null,
  sessions: [],
  messages: {},
  runs: [],
  approvals: [],
  workflows: [],
  captures: [],
  queue: [],
  audit: [],
  sync: { reachability: 'unknown', state: 'idle', message: 'Not paired' },
};

class MemoryStore implements OrdinaryStore {
  value: string | null = null;
  async getItem() { return this.value; }
  async setItem(_key: string, value: string) { this.value = value; }
  async removeItem() { this.value = null; }
}

describe('ordinary mobile storage boundary', () => {
  it('round-trips non-secret controller state', async () => {
    const backing = new MemoryStore();
    const store = new LocalStore(backing);
    await store.save(emptySnapshot);
    expect(await store.load()).toEqual(emptySnapshot);
  });

  it('rejects secret-like fields at any nesting depth', () => {
    expect(() => assertSafeForOrdinaryStorage({ nested: { deviceSecret: 'never persist me' } })).toThrow(/Refusing to persist/);
    expect(() => assertSafeForOrdinaryStorage({ queue: [{ provider_api_key: 'secret' }] })).toThrow(/Refusing to persist/);
  });

  it('drops corrupt persisted JSON', async () => {
    const backing = new MemoryStore();
    backing.value = '{broken';
    const store = new LocalStore(backing);
    expect(await store.load()).toBeNull();
    expect(backing.value).toBeNull();
  });
});
