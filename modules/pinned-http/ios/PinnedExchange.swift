import CryptoKit
import Foundation
import Network
import Security

enum PinnedHttpError: LocalizedError {
  /// Another certificate answered than the pinned one.
  case pinMismatch
  /// The pinned certificate answered, but it is not valid today.
  case notValidToday
  case invalidRequest
  case timedOut
  case tooLarge
  case unreadableAnswer

  var errorDescription: String? {
    switch self {
    case .pinMismatch: return "The certificate is not the pinned one."
    case .notValidToday: return "The certificate of the node has expired, or is not valid yet."
    case .invalidRequest: return "The request is not one that can be pinned."
    case .timedOut: return "The node did not answer in time."
    case .tooLarge: return "The answer is too large."
    case .unreadableAnswer: return "The node ended the answer early or in an unknown form."
    }
  }
}

struct PinnedAnswer {
  let status: Int
  let body: String
  let certificate: Data
}

/// One HTTPS request to a server that is known by the SHA-256 digest of its
/// certificate, and by nothing else.
///
/// A node usually has a certificate that its owner made. `URLSession` can not
/// accept one without an exception from App Transport Security for the whole
/// app, so this speaks HTTP/1.1 over the Network framework, where the check
/// below decides alone. A wrong certificate ends the handshake before the
/// request, with its token or signature, is written. An expired certificate is
/// refused too. The host name is not compared: only the holder of the matching
/// private key can finish the handshake.
///
/// Everything after `send` runs on `queue`, also the timer that ends a silent
/// exchange. So nothing there may wait for an answer of the system.
final class PinnedExchange {
  private static let connectSeconds = 10.0
  private static let silenceSeconds = 30.0

  private let queue = DispatchQueue(label: "app.littlemonkey.pinned-http")
  private let host: NWEndpoint.Host
  private let port: NWEndpoint.Port
  private let request: Data
  private let pin: String

  private var connection: NWConnection?
  private var continuation: CheckedContinuation<PinnedAnswer, Error>?
  private var timer: DispatchWorkItem?
  private var received = Data()
  private var certificate: Data?
  /// Why the certificate was refused; says more than the error of the handshake.
  private var refusal: Error?

  static func send(
    method: String, url: String, headers: [String: String], body: String?, certificateSha256: String
  ) async throws -> PinnedAnswer {
    let exchange = try PinnedExchange(
      method: method, url: url, headers: headers, body: body, certificateSha256: certificateSha256)
    return try await withCheckedThrowingContinuation { continuation in
      exchange.queue.async { exchange.start(continuation) }
    }
  }

  private init(
    method: String, url: String, headers: [String: String], body: String?, certificateSha256: String
  ) throws {
    guard certificateSha256.count == 64,
      let target = URLComponents(string: url), target.scheme?.lowercased() == "https",
      let name = target.host, !name.isEmpty,
      let port = NWEndpoint.Port(rawValue: UInt16(exactly: target.port ?? 443) ?? 0), port != 0
    else { throw PinnedHttpError.invalidRequest }

    let bareName = name.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    let path = target.percentEncodedPath.isEmpty ? "/" : target.percentEncodedPath
    let query = target.percentEncodedQuery.map { "?\($0)" } ?? ""
    let content = Data((body ?? "").utf8)
    let own = ["host", "content-length", "connection"]
    var lines = [
      "\(method) \(path)\(query) HTTP/1.1",
      "Host: \(bareName.contains(":") ? "[\(bareName)]" : bareName):\(port.rawValue)",
      "Connection: close",
      "Content-Length: \(content.count)",
    ]
    lines += headers.filter { !own.contains($0.key.lowercased()) }.map { "\($0.key): \($0.value)" }
    // A line break inside a value would start a header, or a request, of its own.
    guard lines.allSatisfy({ $0.unicodeScalars.allSatisfy { $0.value >= 32 && $0.value != 127 } }) else {
      throw PinnedHttpError.invalidRequest
    }

    self.host = NWEndpoint.Host(bareName)
    self.port = port
    self.request = Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8) + content
    self.pin = certificateSha256
  }

  private func start(_ continuation: CheckedContinuation<PinnedAnswer, Error>) {
    self.continuation = continuation
    let tls = NWProtocolTLS.Options()
    let security = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(security, .TLSv12)
    // A resumed session would skip the check of the certificate.
    sec_protocol_options_set_tls_resumption_enabled(security, false)
    sec_protocol_options_add_tls_application_protocol(security, "http/1.1")
    sec_protocol_options_set_verify_block(
      security,
      { metadata, trust, complete in
        self.check(metadata, sec_trust_copy_ref(trust).takeRetainedValue(), complete)
      }, queue)

    let connection = NWConnection(host: host, port: port, using: NWParameters(tls: tls))
    self.connection = connection
    connection.stateUpdateHandler = { state in self.changed(to: state) }
    expect(within: Self.connectSeconds)
    connection.start(queue: queue)
  }

  /// The certificate comes from the handshake. `SecTrustCopyCertificateChain` has
  /// it too, but evaluates the chain first. A service of the system does that, and
  /// it was seen to take minutes.
  private func check(
    _ metadata: sec_protocol_metadata_t, _ trust: SecTrust, _ complete: @escaping sec_protocol_verify_complete_t
  ) {
    var chain: [SecCertificate] = []
    _ = sec_protocol_metadata_access_peer_certificate_chain(metadata) {
      chain.append(sec_certificate_copy_ref($0).takeRetainedValue())
    }
    guard let leaf = chain.first else { return complete(false) }
    let der = SecCertificateCopyData(leaf) as Data
    guard SHA256.hash(data: der).map({ String(format: "%02x", $0) }).joined() == pin else {
      refusal = PinnedHttpError.pinMismatch
      return complete(false)
    }
    // The pin vouches for the certificate, so what is left is whether it is valid
    // today.
    let answer = { (valid: Bool) in
      if valid { self.certificate = der } else { self.refusal = PinnedHttpError.notValidToday }
      complete(valid)
    }
    if #available(iOS 18.0, macOS 15.0, *) {
      let now = Date()
      guard let start = SecCertificateCopyNotValidBeforeDate(leaf) as Date?,
        let end = SecCertificateCopyNotValidAfterDate(leaf) as Date?
      else { return answer(false) }
      return answer(start <= now && now <= end)
    }
    // Older systems only tell through their service, which may answer late.
    SecTrustSetPolicies(trust, SecPolicyCreateBasicX509())
    SecTrustSetAnchorCertificates(trust, [leaf] as CFArray)
    SecTrustSetAnchorCertificatesOnly(trust, true)
    SecTrustSetNetworkFetchAllowed(trust, false)
    let asked = SecTrustEvaluateAsyncWithError(trust, queue) { _, valid, _ in answer(valid) }
    if asked != errSecSuccess { complete(false) }
  }

  private func changed(to state: NWConnection.State) {
    switch state {
    case .ready:
      expect(within: Self.silenceSeconds)
      connection?.send(content: request, completion: .contentProcessed { error in
        if let error { self.finish(.failure(error)) }
      })
      receive()
    case .waiting(let error):
      // The framework would try again by itself. That is right while the person
      // is asked for access to the local network, but not after an answer.
      switch error {
      case .tls, .posix(.ECONNREFUSED): finish(.failure(error))
      default: break
      }
    case .failed(let error):
      finish(.failure(error))
    default:
      break
    }
  }

  private func receive() {
    connection?.receive(minimumIncompleteLength: 1, maximumLength: 256 * 1024) { data, _, closed, error in
      guard self.continuation != nil else { return }
      self.expect(within: Self.silenceSeconds)
      if let data { self.received.append(data) }
      do {
        if let answer = try HttpAnswer.parse(self.received, closed: closed && error == nil) {
          guard let certificate = self.certificate else { throw PinnedHttpError.pinMismatch }
          let body = String(decoding: answer.body, as: UTF8.self)
          self.finish(.success(PinnedAnswer(status: answer.status, body: body, certificate: certificate)))
        } else if let error {
          throw error
        } else {
          self.receive()
        }
      } catch {
        self.finish(.failure(error))
      }
    }
  }

  private func expect(within seconds: Double) {
    timer?.cancel()
    let timer = DispatchWorkItem { self.finish(.failure(PinnedHttpError.timedOut)) }
    self.timer = timer
    queue.asyncAfter(deadline: .now() + seconds, execute: timer)
  }

  /// Answers once, and lets go of everything that holds this object.
  private func finish(_ result: Result<PinnedAnswer, Error>) {
    guard let continuation else { return }
    self.continuation = nil
    timer?.cancel()
    timer = nil
    connection?.stateUpdateHandler = nil
    connection?.cancel()
    connection = nil
    if case .failure = result, let refusal {
      continuation.resume(throwing: refusal)
    } else {
      continuation.resume(with: result)
    }
  }
}
