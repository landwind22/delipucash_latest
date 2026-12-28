import CryptoKit
import DeviceCheck
import ExpoModulesCore
import Foundation

public class DeviceAttestationModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DeviceAttestation")

    Function("isSupported") { () -> Bool in
      return DCAppAttestService.shared.isSupported
    }

    AsyncFunction("generateAppleKey") { (promise: Promise) in
      guard DCAppAttestService.shared.isSupported else {
        promise.reject("E_APP_ATTEST_UNSUPPORTED", "Apple App Attest is not supported on this device.")
        return
      }
      DCAppAttestService.shared.generateKey { keyId, error in
        if let error = error {
          promise.reject("E_APP_ATTEST_KEY", error.localizedDescription)
          return
        }
        guard let keyId = keyId else {
          promise.reject("E_APP_ATTEST_KEY", "Failed to generate App Attest key.")
          return
        }
        promise.resolve(keyId)
      }
    }

    AsyncFunction("attestAppleKey") { (keyId: String, challenge: String, promise: Promise) in
      guard DCAppAttestService.shared.isSupported else {
        promise.reject("E_APP_ATTEST_UNSUPPORTED", "Apple App Attest is not supported on this device.")
        return
      }
      let clientDataHash = Data(SHA256.hash(data: Data(challenge.utf8)))
      DCAppAttestService.shared.attestKey(keyId, clientDataHash: clientDataHash) { attestation, error in
        if let error = error {
          promise.reject("E_APP_ATTEST_ATTEST", error.localizedDescription)
          return
        }
        guard let attestation = attestation else {
          promise.reject("E_APP_ATTEST_ATTEST", "Failed to attest key.")
          return
        }
        promise.resolve(attestation.base64EncodedString())
      }
    }

    AsyncFunction("generateAppleAssertion") { (keyId: String, clientDataBase64: String, promise: Promise) in
      guard DCAppAttestService.shared.isSupported else {
        promise.reject("E_APP_ATTEST_UNSUPPORTED", "Apple App Attest is not supported on this device.")
        return
      }
      guard let clientData = Data(base64Encoded: clientDataBase64) else {
        promise.reject("E_APP_ATTEST_INVALID_DATA", "clientDataBase64 must be valid base64.")
        return
      }
      let clientDataHash = Data(SHA256.hash(data: clientData))
      DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: clientDataHash) { assertion, error in
        if let error = error {
          promise.reject("E_APP_ATTEST_ASSERTION", error.localizedDescription)
          return
        }
        guard let assertion = assertion else {
          promise.reject("E_APP_ATTEST_ASSERTION", "Failed to generate assertion.")
          return
        }
        promise.resolve(assertion.base64EncodedString())
      }
    }
  }
}
