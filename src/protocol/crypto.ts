import { fromByteArray, toByteArray } from 'base64-js';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

export interface SigningFields {
  protocolVersion: number;
  deviceId: string;
  secretGeneration: number;
  sequence: number;
  timestampMs: number;
  nonce: string;
}

export function urlSafeBase64ToBytes(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) {
    throw new Error('Text is not URL-safe base64.');
  }
  return toByteArray(text.padEnd(Math.ceil(text.length / 4) * 4, '='));
}

export function sha256Hex(input: string | Uint8Array): string {
  return bytesToHex(sha256(typeof input === 'string' ? utf8ToBytes(input) : input));
}

export function canonicalRequest(
  fields: SigningFields,
  method: string,
  pathAndQuery: string,
  body: string,
): string {
  return [
    fields.protocolVersion.toString(),
    method.toUpperCase(),
    pathAndQuery,
    fields.deviceId,
    fields.secretGeneration.toString(),
    fields.sequence.toString(),
    fields.timestampMs.toString(),
    fields.nonce,
    sha256Hex(body),
  ].join('\n');
}

export function signCanonicalRequest(
  deviceSecret: string,
  fields: SigningFields,
  method: string,
  pathAndQuery: string,
  body: string,
): string {
  return bytesToHex(
    hmac(
      sha256,
      utf8ToBytes(deviceSecret),
      utf8ToBytes(canonicalRequest(fields, method, pathAndQuery, body)),
    ),
  );
}

export function certificateFingerprint(pem: string): string {
  const match = pem.match(
    /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/,
  );
  if (!match?.[1]) {
    throw new Error('Pinned certificate PEM is missing a CERTIFICATE block.');
  }
  const der = toByteArray(match[1].replace(/\s/g, ''));
  return sha256Hex(der);
}

export function certificatePemFromDer(derBase64: string): string {
  const lines = derBase64.match(/.{1,64}/g) ?? [];
  return ['-----BEGIN CERTIFICATE-----', ...lines, '-----END CERTIFICATE-----', ''].join('\n');
}

export function bytesToUrlSafeBase64(bytes: Uint8Array): string {
  return fromByteArray(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
