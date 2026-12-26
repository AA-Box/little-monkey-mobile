package app.littlemonkey.pinnedhttp

import java.io.ByteArrayInputStream
import java.io.IOException
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Base64
import java.util.Collections
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The pinned client against a real TLS server on this computer. */
class PinnedHttpTest {
  private val servers = mutableListOf<Node>()

  @After
  fun stop() = servers.forEach { it.close() }

  @Test
  fun `a node with the pinned certificate answers, whatever its host name is`() {
    val node = node(NODE)
    val answer = PinnedHttp.request("POST", node.url, mapOf("x-test" to "yes"), "{\"token\":1}", node.pin)
    assertEquals(200, answer.status)
    assertEquals("ok \u732b", answer.body)
    assertArrayEquals(node.certificate, answer.certificate)
    assertTrue(node.requests.single().contains("x-test: yes"))
    assertTrue(node.requests.single().endsWith("{\"token\":1}"))
  }

  @Test
  fun `another certificate ends the handshake before anything is sent`() {
    val node = node(NODE)
    assertThrows(PinMismatch::class.java) {
      PinnedHttp.request("POST", node.url, emptyMap(), "{\"token\":1}", "0".repeat(64))
    }
    assertEquals(emptyList<String>(), node.requests.toList())
  }

  @Test
  fun `a connection that was kept open is not used for another pin`() {
    val node = node(NODE)
    repeat(2) { PinnedHttp.request("GET", node.url, emptyMap(), null, node.pin) }
    assertThrows(PinMismatch::class.java) {
      PinnedHttp.request("GET", node.url, emptyMap(), null, "f".repeat(64))
    }
    assertEquals(2, node.requests.size)
  }

  @Test
  fun `the pinned certificate is refused once it has expired`() {
    val node = node(EXPIRED)
    val error = assertThrows(IOException::class.java) {
      PinnedHttp.request("GET", node.url, emptyMap(), null, node.pin)
    }
    assertTrue(generateSequence<Throwable>(error) { it.cause }.any { it is java.security.cert.CertificateExpiredException })
    assertEquals(emptyList<String>(), node.requests.toList())
  }

  @Test
  fun `a refusal arrives with its text`() {
    val node = node(NODE, "HTTP/1.1 401 Unauthorized", "{\"message\":\"Remote device is revoked\"}")
    val answer = PinnedHttp.request("GET", node.url, emptyMap(), null, node.pin)
    assertEquals(401, answer.status)
    assertTrue(answer.body.contains("revoked"))
  }

  @Test
  fun `a redirect is not followed`() {
    val node = node(NODE, "HTTP/1.1 302 Found\r\nLocation: /elsewhere", "")
    assertEquals(302, PinnedHttp.request("GET", node.url, emptyMap(), null, node.pin).status)
    assertEquals(1, node.requests.size)
  }

  @Test
  fun `only HTTPS and a complete pin are accepted`() {
    assertThrows(IllegalArgumentException::class.java) {
      PinnedHttp.request("GET", "http://127.0.0.1:1/", emptyMap(), null, "0".repeat(64))
    }
    assertThrows(IllegalArgumentException::class.java) {
      PinnedHttp.request("GET", "https://127.0.0.1:1/", emptyMap(), null, "")
    }
  }

  private fun node(identity: String, head: String = "HTTP/1.1 200 OK", body: String = "ok \u732b") =
    Node(identity, head, body).also { servers += it }

  private class Node(identity: String, private val head: String, private val body: String) {
    private val keys = KeyStore.getInstance("PKCS12").apply {
      load(ByteArrayInputStream(Base64.getMimeDecoder().decode(identity)), PASSWORD)
    }
    val certificate: ByteArray = keys.getCertificate(keys.aliases().nextElement()).encoded
    val pin = MessageDigest.getInstance("SHA-256").digest(certificate).joinToString("") { "%02x".format(it) }
    val requests: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val socket: SSLServerSocket
    val url: String

    init {
      val managers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(keys, PASSWORD) }
      val context = SSLContext.getInstance("TLS").apply { init(managers.keyManagers, null, null) }
      socket = context.serverSocketFactory.createServerSocket(0) as SSLServerSocket
      url = "https://127.0.0.1:${socket.localPort}/v1/remote/pairings/accept"
      thread(isDaemon = true) {
        while (!socket.isClosed) {
          val client = runCatching { socket.accept() as SSLSocket }.getOrNull() ?: break
          thread(isDaemon = true) { runCatching { serve(client) } }
        }
      }
    }

    fun close() = socket.close()

    private fun serve(client: SSLSocket) {
      val input = client.inputStream.buffered()
      while (true) {
        val request = StringBuilder()
        while (!request.endsWith("\r\n\r\n")) {
          val next = input.read()
          if (next < 0) return
          request.append(next.toChar())
        }
        val length = Regex("(?i)content-length: (\\d+)").find(request)?.groupValues?.get(1)?.toInt() ?: 0
        request.append(String(ByteArray(length) { input.read().toByte() }))
        requests += request.toString()
        val bytes = body.toByteArray()
        client.outputStream.write("$head\r\nContent-Length: ${bytes.size}\r\n\r\n".toByteArray() + bytes)
        client.outputStream.flush()
      }
    }
  }

  private companion object {
    val PASSWORD = "test".toCharArray()

    // Identities made for this test only; nothing else trusts or uses them.
    const val NODE = """
      MIIEbQIBAzCCBBsGCSqGSIb3DQEHAaCCBAwEggQIMIIEBDCCApoGCSqGSIb3DQEHBqCCAoswggKHAgEAMIICgAYJKoZIhvcNAQcB
      MF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBBqg0c75izG7s8GBppcw6NEAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFl
      AwQBKgQQpviQKhzEknuTnHkv7iJUIYCCAhCeR4kvby3kFsjVdaFxlv5p+fwYyDkGCMVVIrE6FlBdKwVDNnhF4yyg/81x7y1ePNQO
      kYslP6T/AQ5/9JqIbnjs4AnDDEUnoa0pOUWB1SPViN/OPpByIPV+ZHNh9dkX+wmS1WZfhRGumh/WZp+QbhyZMNkwfE84agsg/t2G
      33I2rTmC5rPgnNs6wkVNdOnfI2d1+xw7KHGn0tDPITQs99OPml2EhTIgqM97VWbdTLyNooO1K2xSIKGydhczB2tyYcq+Hjz81TmG
      WBTx1FxNEzNvrHD3heXordU7LbvuGhCNJHUa8ZUDRObULb4ehFcqQs/I2Rc+vII1QNoZSkCicPO0TkRfYArDzt/JBhwPtPb0yXqx
      ervD8/+K3rrVVw5GHpaxfIdl3ohFi4chiUsDagTx/vH3KHiQcM9kpvnChfIU3ykbNIxgMIK/Xg+B3vCl3p8t7oTmGisopE09L1Sh
      3jIEUnkwhqDNYDQXlU7F0W8nrouRX7di43gmFKlCJJVhLuw2BbVXJL5kB71bWfJcdDqg1DCOdRcmVVnVWMd3UhhcRXA6mkjK1Uq2
      KFWcsgTxER2sZdApQipVeiDX/r7T7Oqj2dPpvzw3uqxS8tMBrCyLEiD/xRI03kTGC7JN+o4OMP7qJ/ICbC4VL+3zCjuXwgOp2mY3
      PoknIrx3MHwcsyBEDLPPSHsPsxrwQa9TWc34f7swggFiBgkqhkiG9w0BBwGgggFTBIIBTzCCAUswggFHBgsqhkiG9w0BDAoBAqCB
      9zCB9DBfBgkqhkiG9w0BBQ0wUjAxBgkqhkiG9w0BBQwwJAQQOtfKQGrj8emSwWGT/UG52AICCAAwDAYIKoZIhvcNAgkFADAdBglg
      hkgBZQMEASoEEHzdh61pl9nvK6MpI4a4RMgEgZAixyiyJYisCyg8Cq5a5bYje+qp3yh19Gecs6A8o9sDviwr+GtyVhGT2BGt2lCm
      mtz7c65qU/PKM36/VzXldXXVKZIOj4zNZMKPOZN2TF6wuoJsW9uhFed4hdWnk7zDu1NT6AHpGAX1E9W9nLa2QeTJf2qZ6dqMxPhO
      V1gc4+P4kaU2zSvhkLQ5XFuE7UDGiAMxPjAXBgkqhkiG9w0BCRQxCh4IAG4AbwBkAGUwIwYJKoZIhvcNAQkVMRYEFGbefWdVIW/7
      ZVg4UFwq7g4L5JKQMEkwMTANBglghkgBZQMEAgEFAAQgxj1Z4bfjwkZfWq0LNyFsBhdRftXvbt7vTjrzbCOSecUEENx/rcsnDYQB
      MJTD4WtuszYCAggA
    """
    const val EXPIRED = """
      MIIEgwIBAzCCBDEGCSqGSIb3DQEHAaCCBCIEggQeMIIEGjCCAqoGCSqGSIb3DQEHBqCCApswggKXAgEAMIICkAYJKoZIhvcNAQcB
      MF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBB07wHUUaE8nrmtvx2pVgiDAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFl
      AwQBKgQQRySnIGff4vnPzy+iqOKXIoCCAiBtV4ISoFP932Iv7ms5kV4K6fZcBEfdCrf4vb/d2g0JfZBwz6ObzEbz/R4y+SYpzRo/
      7pYiYqEU+Oga/Tv2e9QqgZ+A5NXQEbIZ7UHjW6WFHGmU1nUAOKjaxac0kzy0Yd6HjlWswjdQI6ykznc6g+qMDtrmYbpaJ3tg7uBM
      zzXlmLFRKkS2uFligHflN+GzWlM3XEEWR6m5z5yBiVhRRbmcREsDuluUaPtH13Em+hKtdC4x13fHVyEehDeKOeptw4eTH6ohERND
      +8OxZVbnlwaVrRfKIIXzrDzbv6SIsZUMka122wzcQJsuf1ykvrWG7iCkUDSgq8JmJSzYXSIuBhnCGsj74ku78YLx076XNFAAKR3a
      KfOIJ1vc0PNc1UQBNddqLQ5SoLlUoRG+o1+ZDziO9uTDQYAAjVCOcTgtXkMdWX7XKHOCRPA9RfkmfiSSB9ULPmY+v/FEGSCaKRVz
      VoMdqHB/HpN+PyHOzalz9ey38V+MVGe6B1LUZgnpD8R9AG76jmMkg2TkYNMy1vz0lPtlPk91eboZqGwX6GHNdrhpm2lAqcsiEnB7
      h0bno8lgmpuU4mEI6yKJFp+/stNeHrUUTlKcdeMwqFOderA8r4lG0962SkGDlwJIVxkhDmLst0g1tiNYFiKctuhSudqXU/gBA7xn
      nSYlgpHr7fHpzQ8wyJdftw1Xodn6nTMxhjZmmZZ2hd8anIJCOnTygvCG1ZFUMIIBaAYJKoZIhvcNAQcBoIIBWQSCAVUwggFRMIIB
      TQYLKoZIhvcNAQwKAQKggfcwgfQwXwYJKoZIhvcNAQUNMFIwMQYJKoZIhvcNAQUMMCQEEM1wJcXIc6Vhd0DfxOVJXC8CAggAMAwG
      CCqGSIb3DQIJBQAwHQYJYIZIAWUDBAEqBBD8CLzLUkdpRlBJm308izAaBIGQ96oQuk7sPMvyf/prpCm5m8AXK6z8zejqU2jeUZCY
      QGv9W3l9vmnqsEaG2cAZ0P73JWsnM7afkVHkAN1Uy2LL3QGIDb8/t4nxDHdSKHTQtZD5lTDpX5/2BvtRUDpGapHIwvfe33IbDmYJ
      snucK/PxpWV3nREslJbRBYVlg6U7/C3HLD5DNF3u+afYrSYO4B0jMUQwHQYJKoZIhvcNAQkUMRAeDgBlAHgAcABpAHIAZQBkMCMG
      CSqGSIb3DQEJFTEWBBRYa1udr/VAzkIJcYO+W7Byi8hbcTBJMDEwDQYJYIZIAWUDBAIBBQAEIAwg/agc3d8DpGZrqRfR2/D78kj1
      CAmAmBtzYvu7X3ZtBBAx9cYIAJo/G1jt+nwskju8AgIIAA==
    """
  }
}
