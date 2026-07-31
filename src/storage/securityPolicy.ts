const FORBIDDEN_PERSISTED_KEYS = [
  /provider.?key/i,
  /api.?key/i,
  /model.?secret/i,
  /workspace.?secret/i,
  /private.?key/i,
  /device.?secret/i,
  /pairing.?token/i,
] as const;

export function assertSafeForOrdinaryStorage(value: unknown, path = 'root'): void {
  if (!value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeForOrdinaryStorage(item, `${path}[${index}]`));
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_PERSISTED_KEYS.some((pattern) => pattern.test(key))) {
      throw new Error(`Refusing to persist secret-like field at ${path}.${key}.`);
    }
    assertSafeForOrdinaryStorage(nested, `${path}.${key}`);
  }
}
