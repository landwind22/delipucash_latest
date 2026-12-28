package expo.modules.deviceattestation

import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DeviceAttestationModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DeviceAttestation")

    Function("isSupported") {
      appContext.reactContext != null
    }

    AsyncFunction("requestPlayIntegrityToken") { nonce: String, cloudProjectNumber: Double?, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_PLAY_INTEGRITY", "React context is unavailable.", null)
        return@AsyncFunction
      }

      val integrityManager = IntegrityManagerFactory.create(context.applicationContext ?: context)
      val requestBuilder = IntegrityTokenRequest.builder().setNonce(nonce)
      if (cloudProjectNumber != null && cloudProjectNumber.isFinite() && cloudProjectNumber > 0.0) {
        requestBuilder.setCloudProjectNumber(cloudProjectNumber.toLong())
      }

      integrityManager
        .requestIntegrityToken(requestBuilder.build())
        .addOnSuccessListener { response ->
          promise.resolve(response.token())
        }
        .addOnFailureListener { error ->
          promise.reject(
            "E_PLAY_INTEGRITY",
            error.message ?: "Play Integrity token request failed.",
            error,
          )
        }
    }
  }
}
