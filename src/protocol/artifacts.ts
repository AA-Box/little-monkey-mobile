import { toByteArray } from 'base64-js';
import { RemoteArtifact } from '../domain/types';
import { sha256Hex } from './crypto';

/** The bytes of an artifact, or an error when size, encoding or digest differ
 * from what it declares. Used for what arrives and for what was saved. */
export function verifiedArtifactBytes(artifact: RemoteArtifact): Uint8Array {
  if (!/^[a-f0-9]{64}$/.test(artifact.contentSha256) || artifact.contentBase64.length === 0) {
    throw new Error('Remote artifact response is incomplete.');
  }
  let bytes: Uint8Array;
  try {
    bytes = toByteArray(artifact.contentBase64);
  } catch {
    throw new Error('Remote artifact content is not valid base64.');
  }
  if (bytes.length !== artifact.sizeBytes || sha256Hex(bytes) !== artifact.contentSha256) {
    throw new Error('Remote artifact failed end-to-end digest verification.');
  }
  return bytes;
}
