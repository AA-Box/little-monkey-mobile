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
  /** The certificate that the node proved to hold. Only from a pinned client. */
  peerCertificatePem?: string;
}

export interface PinnedHttpClient {
  readonly pinningMode: 'native' | 'development-unpinned';
  request(request: HttpRequest): Promise<HttpResponse>;
}

export class PinningUnavailableError extends Error {
  constructor() {
    super(
      'This build cannot check the certificate of a node, because its native part is missing (Expo Go and the web build have none). Use a development or release build, Demo mode, or explicitly enable unpinned development transport.',
    );
    this.name = 'PinningUnavailableError';
  }
}

/** Another certificate answered. The connection ended before a request was
 * sent, so neither a token nor a signature left the phone. */
export class CertificateMismatchError extends Error {
  constructor() {
    super(
      'Another certificate answered than the one this phone was given for the node. Nothing was sent. If the node has a new certificate, pair again with a new code; otherwise something else answers at its address.',
    );
    this.name = 'CertificateMismatchError';
  }
}

export function parseBody(text: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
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
    return { status: response.status, ok: response.ok, body: parseBody(await response.text()) };
  }
}
