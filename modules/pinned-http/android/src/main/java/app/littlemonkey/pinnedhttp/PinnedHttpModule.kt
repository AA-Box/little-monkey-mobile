package app.littlemonkey.pinnedhttp

import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class PinnedRequest : Record {
  @Field val method: String = "GET"
  @Field val url: String = ""
  @Field val headers: Map<String, String> = emptyMap()
  @Field val body: String? = null
  @Field val certificateSha256: String = ""
}

private class CertificateMismatchException(cause: Throwable) :
  CodedException("ERR_CERTIFICATE_MISMATCH", cause.message, cause)

class PinnedHttpModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LittleMonkeyPinnedHttp")

    AsyncFunction("request") Coroutine { request: PinnedRequest ->
      withContext(Dispatchers.IO) {
        val answer = try {
          PinnedHttp.request(request.method, request.url, request.headers, request.body, request.certificateSha256)
        } catch (mismatch: PinMismatch) {
          throw CertificateMismatchException(mismatch)
        }
        mapOf(
          "status" to answer.status,
          "body" to answer.body,
          "certificate" to Base64.encodeToString(answer.certificate, Base64.NO_WRAP),
        )
      }
    }
  }
}
