import { toByteArray } from 'base64-js';
import { nativePinnedHttp, PinnedHttpNative } from '../../modules/pinned-http';
import { certificatePemFromDer, sha256Hex } from './crypto';
import {
  CertificateMismatchError,
  FetchHttpClient,
  HttpRequest,
  HttpResponse,
  parseBody,
  PinnedHttpClient,
} from './http';

/** Expo puts a sentence about the function that was called in front of the
 * reason. The person is only helped by the reason. */
function withoutWrapping(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  const reason = error.message.split('→ Caused by: ').pop()?.trim();
  return reason && reason !== error.message ? new Error(reason) : error;
}

/** Talks to the node through the native module in `modules/pinned-http`, which
 * ends the TLS handshake when the certificate has another SHA-256 digest than
 * the paired one. That happens before the request is sent. */
export class NativePinnedHttpClient implements PinnedHttpClient {
  readonly pinningMode = 'native' as const;

  constructor(private readonly native: PinnedHttpNative) {}

  async request(request: HttpRequest): Promise<HttpResponse> {
    const expected = request.expectedCertificateSha256.toLowerCase();
    const answer = await this.native
      .request({
        method: request.method,
        url: request.url,
        headers: request.headers ?? {},
        body: request.body ?? null,
        certificateSha256: expected,
      })
      .catch((error: unknown) => {
        throw (error as { code?: unknown } | null)?.code === 'ERR_CERTIFICATE_MISMATCH'
          ? new CertificateMismatchError()
          : withoutWrapping(error);
      });
    // Looked at once more here, so that no answer is used on the word of the
    // native side alone.
    if (sha256Hex(toByteArray(answer.certificate)) !== expected) throw new CertificateMismatchError();
    return {
      status: answer.status,
      ok: answer.status >= 200 && answer.status < 300,
      body: parseBody(answer.body),
      peerCertificatePem: certificatePemFromDer(answer.certificate),
    };
  }
}

export const nativePinningAvailable = nativePinnedHttp !== null;

/** The pinned client wherever the build has one; the development switch only
 * matters in a build without it. */
export function createHttpClient(allowUnpinnedDevelopmentTransport: boolean): PinnedHttpClient {
  return nativePinnedHttp
    ? new NativePinnedHttpClient(nativePinnedHttp)
    : new FetchHttpClient(allowUnpinnedDevelopmentTransport);
}
