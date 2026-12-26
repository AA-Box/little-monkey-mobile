import Foundation

/// An HTTP/1.1 answer, read from the bytes that have arrived so far.
struct HttpAnswer {
  /// An artifact of 32 MiB arrives as 43 MiB of base64 inside JSON.
  static let maxBytes = 64 * 1024 * 1024

  let status: Int
  let body: Data

  private static let lineEnd = Data("\r\n".utf8)
  private static let headEnd = Data("\r\n\r\n".utf8)

  /// Nil while more has to arrive. `closed` means that the node ended the
  /// connection in an orderly way, so that nothing more will.
  static func parse(_ bytes: Data, closed: Bool) throws -> HttpAnswer? {
    guard bytes.count <= maxBytes else { throw PinnedHttpError.tooLarge }
    guard let answer = try parse(bytes) ?? (closed ? parseUntilClosed(bytes) : nil) else {
      if closed { throw PinnedHttpError.unreadableAnswer }
      return nil
    }
    return answer
  }

  private struct Head {
    let status: Int
    let headers: [String: String]
    let bodyStart: Data.Index
  }

  private static func parse(_ bytes: Data) throws -> HttpAnswer? {
    guard let head = try readHead(of: bytes) else { return nil }
    if head.status == 204 || head.status == 304 {
      return HttpAnswer(status: head.status, body: Data())
    }
    if let encoding = head.headers["transfer-encoding"] {
      guard encoding.lowercased() == "chunked" else { throw PinnedHttpError.unreadableAnswer }
      return try unchunk(bytes, from: head.bodyStart).map { HttpAnswer(status: head.status, body: $0) }
    }
    guard let text = head.headers["content-length"] else { return nil }
    guard let length = Int(text), length >= 0 else { throw PinnedHttpError.unreadableAnswer }
    guard length <= maxBytes else { throw PinnedHttpError.tooLarge }
    guard bytes.endIndex - head.bodyStart >= length else { return nil }
    return HttpAnswer(status: head.status, body: Data(bytes[head.bodyStart..<(head.bodyStart + length)]))
  }

  /// Without a length, the end of the connection is the end of the body.
  private static func parseUntilClosed(_ bytes: Data) throws -> HttpAnswer? {
    guard let head = try readHead(of: bytes),
      head.headers["content-length"] == nil, head.headers["transfer-encoding"] == nil
    else { return nil }
    return HttpAnswer(status: head.status, body: Data(bytes[head.bodyStart...]))
  }

  private static func readHead(of bytes: Data) throws -> Head? {
    var start = bytes.startIndex
    while let end = bytes.range(of: headEnd, in: start..<bytes.endIndex) {
      let lines = String(decoding: bytes[start..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
      let statusLine = lines[0].split(separator: " ", maxSplits: 2)
      guard statusLine.count >= 2, statusLine[0].hasPrefix("HTTP/1."), let status = Int(statusLine[1]) else {
        throw PinnedHttpError.unreadableAnswer
      }
      // 100 to 199 only announce the real answer.
      if (100..<200).contains(status) {
        start = end.upperBound
        continue
      }
      var headers: [String: String] = [:]
      for line in lines.dropFirst() {
        guard let colon = line.firstIndex(of: ":") else { throw PinnedHttpError.unreadableAnswer }
        headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
      }
      return Head(status: status, headers: headers, bodyStart: end.upperBound)
    }
    return nil
  }

  private static func unchunk(_ bytes: Data, from bodyStart: Data.Index) throws -> Data? {
    var body = Data()
    var position = bodyStart
    while let sizeEnd = bytes.range(of: lineEnd, in: position..<bytes.endIndex) {
      let line = String(decoding: bytes[position..<sizeEnd.lowerBound], as: UTF8.self)
      let size = line.prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces)
      guard let length = Int(size, radix: 16), (0...maxBytes).contains(length) else {
        throw PinnedHttpError.unreadableAnswer
      }
      if length == 0 { return body }
      let chunkEnd = sizeEnd.upperBound + length
      guard bytes.endIndex >= chunkEnd + lineEnd.count else { return nil }
      body.append(bytes[sizeEnd.upperBound..<chunkEnd])
      position = chunkEnd + lineEnd.count
    }
    return nil
  }
}
