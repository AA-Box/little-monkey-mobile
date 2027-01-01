import CryptoKit
import Foundation

/// The pinned connection of iOS against real TLS servers. It uses nothing that
/// only a phone has, so it runs on a Mac: `python3 tests/run.py`.
@main
struct PinnedExchangeTest {
  static func main() async {
    let environment = ProcessInfo.processInfo.environment
    let node = environment["NODE_URL"]!
    let nodePin = environment["NODE_PIN"]!
    let expired = environment["EXPIRED_URL"]!
    let expiredPin = environment["EXPIRED_PIN"]!
    let otherPin = String(repeating: "ab", count: 32)
    var failures = 0

    func check(_ name: String, _ passed: Bool, _ result: Result<PinnedAnswer, Error>? = nil) {
      print(passed ? "ok    \(name)" : "FAIL  \(name): \(String(describing: result))")
      if !passed { failures += 1 }
    }

    func send(
      _ url: String, pin: String, method: String = "GET", headers: [String: String] = [:], body: String? = nil
    ) async -> Result<PinnedAnswer, Error> {
      do {
        return .success(
          try await PinnedExchange.send(
            method: method, url: url, headers: headers, body: body, certificateSha256: pin))
      } catch {
        return .failure(error)
      }
    }

    func isMismatch(_ result: Result<PinnedAnswer, Error>) -> Bool {
      if case .failure(PinnedHttpError.pinMismatch) = result { return true }
      return false
    }

    func isOtherFailure(_ result: Result<PinnedAnswer, Error>) -> Bool {
      if case .failure = result { return !isMismatch(result) }
      return false
    }

    /// How many requests both servers have read, not counting this question.
    func requests() async -> String? {
      try? await send(node + "/count", pin: nodePin).get().body
    }

    let echo = await send(
      node + "/echo?a=b", pin: nodePin, method: "POST", headers: ["x-test": "yes"], body: "{\"token\":\"猫\"}")
    let answer = try? echo.get()
    check("the pinned node answers, whatever its host name is", answer?.status == 200, echo)
    check("the request arrives whole", answer?.body == "POST /echo?a=b yes {\"token\":\"猫\"}", echo)
    check(
      "the certificate that answered is handed over",
      answer.map { SHA256.hash(data: $0.certificate).map { String(format: "%02x", $0) }.joined() } == nodePin, echo)

    let before = await requests()
    let mismatch = await send(node + "/echo", pin: otherPin, method: "POST", body: "secret")
    check("another certificate is reported as such", isMismatch(mismatch), mismatch)
    let old = await send(expired + "/echo", pin: expiredPin, method: "POST", body: "secret")
    check("the pinned certificate is refused once it has expired", isOtherFailure(old), old)
    let after = await requests()
    check("neither of them received a request", before != nil && before == after)

    let refusal = await send(node + "/refuse", pin: nodePin)
    check(
      "a refusal arrives with its text",
      (try? refusal.get()).map { $0.status == 401 && $0.body.contains("revoked") } == true, refusal)
    let redirect = await send(node + "/redirect", pin: nodePin)
    check("a redirect is not followed", (try? redirect.get())?.status == 302, redirect)
    let chunked = await send(node + "/chunked", pin: nodePin)
    check("an answer in chunks is put together", (try? chunked.get())?.body == "one two", chunked)
    let large = await send(node + "/large", pin: nodePin)
    check("a large answer arrives whole", (try? large.get())?.body.utf8.count == 5_000_000)
    let cut = await send(node + "/cut", pin: nodePin)
    check("an answer that ends early is an error", isOtherFailure(cut), cut)

    let plain = await send(node.replacingOccurrences(of: "https", with: "http"), pin: nodePin)
    check("only HTTPS is accepted", isOtherFailure(plain), plain)
    let injected = await send(node + "/echo", pin: nodePin, headers: ["x-test": "a\r\nx-other: b"])
    check("a header cannot start another one", isOtherFailure(injected), injected)
    let started = Date()
    let nobody = await send("https://127.0.0.1:1/", pin: nodePin)
    check(
      "a closed port is reported at once", isOtherFailure(nobody) && Date().timeIntervalSince(started) < 5, nobody)

    // The service of the system that evaluates certificates, where it may be paused.
    let service = (environment["TRUSTD"] ?? "").split(separator: " ").compactMap { pid_t($0) }
    if !service.isEmpty {
      service.forEach { kill($0, SIGSTOP) }
      let wake = Task {
        try await Task.sleep(nanoseconds: 20_000_000_000)
        service.forEach { kill($0, SIGCONT) }
      }
      let asked = Date()
      let during = await send(node + "/echo", pin: nodePin)
      let seconds = Date().timeIntervalSince(asked)
      wake.cancel()
      service.forEach { kill($0, SIGCONT) }
      check("a silent certificate service holds nothing up for longer than the limit", seconds < 14, during)
      if environment["READS_DATES"] != nil {
        check("the node answers without that service", (try? during.get())?.status == 200, during)
      }
    }

    print(failures == 0 ? "All passed." : "\(failures) failed.")
    exit(failures == 0 ? 0 : 1)
  }
}
