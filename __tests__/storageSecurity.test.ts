import { pairedProfile } from './support/node';
import { LocalStore, STORED_LIST_LIMITS, type OrdinaryStore } from '../src/storage/localStore';
import {
  assertSafeForOrdinaryStorage,
  containsCredentialText,
  NOT_KEPT_OFFLINE,
  redactForOfflineStorage,
} from '../src/storage/securityPolicy';
import type { AppSnapshot, ChatMessage } from '../src/domain/types';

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
  freshness: { messagesAtMs: {} },
};

function message(sessionId: string, index: number, text: string, delivery: ChatMessage['delivery'] = 'sent'): ChatMessage {
  return { id: `${sessionId}-${index}`, sessionId, role: 'user', text, createdAtMs: index, delivery };
}

function session(id: string) {
  return { id, title: id, modelLabel: 'model', updatedAtMs: 1, unreadCount: 0 };
}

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

  it('reads a state that was saved before lists had times, and rejects a broken time', async () => {
    const { freshness: _freshness, ...older } = emptySnapshot;
    const backing = new MemoryStore();
    backing.value = JSON.stringify({ schemaVersion: 1, snapshot: older });
    expect(await new LocalStore(backing).load()).toEqual(emptySnapshot);
    backing.value = JSON.stringify({
      schemaVersion: 1,
      snapshot: { ...emptySnapshot, freshness: { messagesAtMs: {}, runsAtMs: 'yesterday' } },
    });
    expect(await new LocalStore(backing).load()).toBeNull();
  });

  it('starts without a computer where the demo of 1.1.0 was open, and keeps a real one', async () => {
    const saved = (mode: string) => {
      const backing = new MemoryStore();
      backing.value = JSON.stringify({ schemaVersion: 1, snapshot: { ...emptySnapshot, profile: { ...pairedProfile(), mode } } });
      return new LocalStore(backing).load();
    };
    expect(await saved('demo')).toBeNull();
    expect((await saved('remote'))?.profile?.runnerId).toBe('runner-one');
  });
});

describe('what is kept of the chats', () => {
  it('keeps the newest messages, and leaves out a chat that does not fit instead of showing it as empty', async () => {
    const many = Array.from({ length: STORED_LIST_LIMITS.messagesPerSession + 5 }, (_, index) => message('many', index, 'short'));
    const snapshot: AppSnapshot = {
      ...emptySnapshot,
      sessions: [session('many'), session('empty'), session('huge')],
      messages: { many, empty: [], huge: [message('huge', 0, 'x'.repeat(STORED_LIST_LIMITS.messageCharacters))] },
      freshness: { refreshedAtMs: 9, sessionsAtMs: 9, messagesAtMs: { many: 9, empty: 9, huge: 9 } },
    };
    const backing = new MemoryStore();
    const store = new LocalStore(backing);
    await store.save(snapshot);
    const loaded = (await store.load())!;
    expect(loaded.messages.many).toEqual(many.slice(5));
    expect(loaded.messages.empty).toEqual([]);
    expect(loaded.messages.huge).toBeUndefined();
    expect(loaded.freshness.messagesAtMs).toEqual({ many: 9, empty: 9 });
  });

  it('never drops or changes a prompt that has not reached the node', async () => {
    const waiting = message('huge', 1, `use sk-${'a'.repeat(24)}`, 'queued');
    const backing = new MemoryStore();
    const store = new LocalStore(backing);
    await store.save({
      ...emptySnapshot,
      sessions: [session('huge')],
      messages: { huge: [message('huge', 0, 'x'.repeat(STORED_LIST_LIMITS.messageCharacters + 1)), waiting] },
    });
    expect((await store.load())!.messages.huge).toEqual([waiting]);
  });

  it('replaces a credential that somebody wrote into a chat', async () => {
    const backing = new MemoryStore();
    const store = new LocalStore(backing);
    await store.save({
      ...emptySnapshot,
      sessions: [session('one')],
      messages: { one: [message('one', 0, `key: sk-${'a'.repeat(24)} ok`)] },
    });
    expect(backing.value).not.toContain('sk-aaaa');
    expect((await store.load())!.messages.one?.[0]?.text).toBe(`key: ${NOT_KEPT_OFFLINE} ok`);
  });
});

describe('redaction of offline copies', () => {
  it('leaves out credential fields and keeps counters that only sound alike', () => {
    expect(
      redactForOfflineStorage({
        input_tokens: 12,
        headers: { Authorization: 'x', accept: 'json' },
        calls: [{ api_key: 'x', refreshToken: 'x', db_password: 'x', name: 'read' }],
      }),
    ).toEqual({ input_tokens: 12, headers: { accept: 'json' }, calls: [{ name: 'read' }] });
  });

  it('recognizes credentials by their shape', () => {
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJl'].join('.');
    for (const text of [
      `gh${'p_'}${'a'.repeat(36)}`,
      `AKIA${'A'.repeat(16)}`,
      `Bearer ${'a'.repeat(30)}`,
      `littlemonkey://pair/${'a'.repeat(30)}`,
      `-----BEGIN ${'PRIVATE KEY'}-----\nabc\n-----END ${'PRIVATE KEY'}-----`,
      jwt,
    ]) {
      expect(containsCredentialText(`before ${text} after`)).toBe(true);
    }
    expect(containsCredentialText('The bearer of this task-list is sk-short.')).toBe(false);
  });
});
