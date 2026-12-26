import { requireOptionalNativeModule } from 'expo';

export interface PinnedHttpNativeRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  /** Lower-case hex SHA-256 of the DER certificate that must answer. */
  certificateSha256: string;
}

export interface PinnedHttpNativeResponse {
  status: number;
  body: string;
  /** The DER certificate that answered, in base64. */
  certificate: string;
}

export interface PinnedHttpNative {
  /** Rejects with the code `ERR_CERTIFICATE_MISMATCH` when another certificate
   * answers. */
  request(request: PinnedHttpNativeRequest): Promise<PinnedHttpNativeResponse>;
}

/** Null in Expo Go and on the web, which do not contain this module. */
export const nativePinnedHttp = requireOptionalNativeModule<PinnedHttpNative>('LittleMonkeyPinnedHttp');
