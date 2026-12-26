import ExpoModulesCore
import Foundation

struct PinnedRequest: Record {
  @Field var method: String = "GET"
  @Field var url: String = ""
  @Field var headers: [String: String] = [:]
  @Field var body: String?
  @Field var certificateSha256: String = ""
}

/// Reaches JavaScript with the code `ERR_CERTIFICATE_MISMATCH`, which Expo
/// makes from the name of this class.
internal final class CertificateMismatchException: Exception {
  override var reason: String {
    "The certificate is not the pinned one."
  }
}

public final class PinnedHttpModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LittleMonkeyPinnedHttp")

    AsyncFunction("request") { (request: PinnedRequest) async throws -> [String: Any] in
      do {
        let answer = try await PinnedExchange.send(
          method: request.method, url: request.url, headers: request.headers, body: request.body,
          certificateSha256: request.certificateSha256)
        return [
          "status": answer.status,
          "body": answer.body,
          "certificate": answer.certificate.base64EncodedString(),
        ]
      } catch PinnedHttpError.pinMismatch {
        throw CertificateMismatchException()
      }
    }
  }
}
