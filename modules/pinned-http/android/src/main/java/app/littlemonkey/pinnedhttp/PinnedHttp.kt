package app.littlemonkey.pinnedhttp

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509TrustManager

/** Another certificate answered than the pinned one. */
internal class PinMismatch : CertificateException("The certificate is not the pinned one.")

internal class PinnedAnswer(val status: Int, val body: String, val certificate: ByteArray)

/**
 * One HTTPS request to a server that is known by the SHA-256 digest of its
 * certificate, and by nothing else.
 *
 * A node usually has a certificate that its owner made, so no authority and no
 * list of the system vouches for it. The digest does: only the holder of the
 * matching private key can finish the handshake. The host name is therefore not
 * compared, and a wrong certificate ends the handshake before the request, with
 * its token or signature, is written. An expired certificate is refused too.
 *
 * Nothing in this file needs Android, so that it can be tested on a computer.
 */
internal object PinnedHttp {
  private const val CONNECT_TIMEOUT_MS = 10_000
  private const val READ_TIMEOUT_MS = 30_000

  /** An artifact of 32 MiB arrives as 43 MiB of base64 inside JSON. */
  private const val MAX_BODY_BYTES = 64 * 1024 * 1024

  /** One per pin: a kept connection is only ever used again for the same pin. */
  private val socketFactories = ConcurrentHashMap<String, SSLSocketFactory>()

  /** @throws PinMismatch when another certificate answers. */
  fun request(
    method: String,
    url: String,
    headers: Map<String, String>,
    body: String?,
    certificateSha256: String,
  ): PinnedAnswer {
    require(certificateSha256.length == 64) { "The pin is not a SHA-256 digest." }
    val target = URL(url)
    require(target.protocol == "https") { "Only HTTPS can be pinned." }
    val connection = target.openConnection() as HttpsURLConnection
    connection.sslSocketFactory = socketFactories.getOrPut(certificateSha256) { socketFactory(certificateSha256) }
    connection.setHostnameVerifier { _, session ->
      sha256(session.peerCertificates.first().encoded) == certificateSha256
    }
    connection.connectTimeout = CONNECT_TIMEOUT_MS
    connection.readTimeout = READ_TIMEOUT_MS
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.requestMethod = method
    headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
    try {
      if (body != null) {
        connection.doOutput = true
        connection.outputStream.use { it.write(body.toByteArray()) }
      }
      val status = connection.responseCode
      // Before the body: once that is read, the connection is given back and no
      // longer tells which certificate it had.
      val certificate = connection.serverCertificates.first().encoded
      val stream = if (status >= 400) connection.errorStream else connection.inputStream
      val text = stream?.use { read(it) } ?: ""
      return PinnedAnswer(status, text, certificate)
    } catch (error: IOException) {
      throw generateSequence<Throwable>(error) { it.cause }.firstOrNull { it is PinMismatch } ?: error
    }
  }

  private fun read(stream: InputStream): String {
    val bytes = ByteArrayOutputStream()
    val buffer = ByteArray(64 * 1024)
    while (true) {
      val count = stream.read(buffer)
      if (count < 0) return bytes.toString("UTF-8")
      if (bytes.size() + count > MAX_BODY_BYTES) throw IOException("The answer is too large.")
      bytes.write(buffer, 0, count)
    }
  }

  private fun socketFactory(certificateSha256: String): SSLSocketFactory {
    val context = SSLContext.getInstance("TLS")
    context.init(null, arrayOf(PinnedTrust(certificateSha256)), SecureRandom())
    return context.socketFactory
  }

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private class PinnedTrust(private val certificateSha256: String) : X509TrustManager {
    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
      val certificate = chain?.firstOrNull() ?: throw CertificateException("No certificate was shown.")
      if (sha256(certificate.encoded) != certificateSha256) throw PinMismatch()
      certificate.checkValidity()
    }

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?): Unit =
      throw CertificateException("This side is never a server.")

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
  }
}
