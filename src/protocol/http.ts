export interface HttpRequest {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  expectedCertificateSha256: string;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  body: unknown;
}

export interface PinnedHttpClient {
  readonly pinningMode: 'native' | 'development-unpinned';
  request(request: HttpRequest): Promise<HttpResponse>;
}

export class PinningUnavailableError extends Error {
  constructor() {
    super(
      'Certificate pinning requires the production native HTTP adapter. Use Demo mode, install the native adapter, or explicitly enable unpinned development transport.',
    );
    this.name = 'PinningUnavailableError';
  }
}

/**
 * Expo's standard fetch API does not expose the peer certificate. This adapter
 * therefore refuses network access by default. The opt-in exists only for a
 * trusted development LAN and is visibly marked in the UI.
 */
export class FetchHttpClient implements PinnedHttpClient {
  readonly pinningMode = 'development-unpinned' as const;

  constructor(private readonly allowUnpinnedDevelopmentTransport = false) {}

  async request(request: HttpRequest): Promise<HttpResponse> {
    if (!this.allowUnpinnedDevelopmentTransport) {
      throw new PinningUnavailableError();
    }
    const response = await fetch(request.url, {
      method: request.method,
      ...(request.headers ? { headers: request.headers } : {}),
      ...(request.body === undefined ? {} : { body: request.body }),
    });
    const text = await response.text();
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { message: text };
      }
    }
    return { status: response.status, ok: response.ok, body };
  }
}

/**
 * Contract for a development-build module backed by URLSession/OkHttp. Its
 * implementation must compare the peer DER certificate SHA-256 digest to
 * `expectedCertificateSha256` before returning any response bytes.
 */
export interface NativePinnedHttpClient extends PinnedHttpClient {
  readonly pinningMode: 'native';
}
