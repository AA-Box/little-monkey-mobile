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

/** Field names that hold a credential in run events and tool payloads. Wider
 * than the list above: these are left out instead of refusing the whole copy. */
const CREDENTIAL_KEY = /(password|passphrase|credentials?|authorization|cookie|secret|token)$/i;

/** Credentials that are recognizable by their own shape inside free text. */
const CREDENTIAL_TEXT = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /littlemonkey:\/\/pair\/[A-Za-z0-9_-]+/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g,
] as const;

export const NOT_KEPT_OFFLINE = '[not kept offline]';

function withoutCredentialText(text: string): string {
  return CREDENTIAL_TEXT.reduce((current, pattern) => current.replace(pattern, NOT_KEPT_OFFLINE), text);
}

export function containsCredentialText(text: string): boolean {
  return withoutCredentialText(text) !== text;
}

/** A copy that may be written to this phone for reading without the node:
 * credential fields are left out and recognizable credentials in text are
 * replaced. What cannot be recognized is not claimed to be found. */
export function redactForOfflineStorage<T>(value: T): T {
  const redact = (current: unknown): unknown => {
    if (typeof current === 'string') return withoutCredentialText(current);
    if (!current || typeof current !== 'object') return current;
    if (Array.isArray(current)) return current.map(redact);
    return Object.fromEntries(
      Object.entries(current)
        .filter(([key]) => !CREDENTIAL_KEY.test(key) && !FORBIDDEN_PERSISTED_KEYS.some((pattern) => pattern.test(key)))
        .map(([key, nested]) => [key, redact(nested)]),
    );
  };
  return redact(value) as T;
}
