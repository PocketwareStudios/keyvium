import CryptoKit
import Foundation

/// The secure channel's primitives on CryptoKit, for src/core/secure.ts (the `Primitives` interface).
/// Binary values cross the bridge as base64; failures return "" (a valid result never is empty).
public enum ChannelCrypto {
	/// [private key, public key], raw 32 bytes each, base64.
	public static func x25519() -> [String] {
		let k = Curve25519.KeyAgreement.PrivateKey()
		return [k.rawRepresentation.base64EncodedString(), k.publicKey.rawRepresentation.base64EncodedString()]
	}

	public static func shared(_ priv: String, _ peerPub: String) -> String {
		guard let p = Data(base64Encoded: priv), let q = Data(base64Encoded: peerPub),
		      let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: p),
		      let pub = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: q),
		      let secret = try? key.sharedSecretFromKeyAgreement(with: pub)
		else { return "" }
		return secret.withUnsafeBytes { Data($0) }.base64EncodedString()
	}

	public static func hkdf(_ ikm: String, _ salt: String, _ info: String, _ length: Int) -> String {
		guard let i = Data(base64Encoded: ikm), length > 0, length <= 255 * 32 else { return "" }
		let key = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: i), salt: Data(salt.utf8),
		                                 info: Data(info.utf8), outputByteCount: length)
		return key.withUnsafeBytes { Data($0) }.base64EncodedString()
	}

	/// ChaCha20-Poly1305, nonce = 4 zero bytes + 8-byte big-endian counter; ciphertext‖tag, base64.
	public static func seal(_ key: String, _ counter: Double, _ plaintext: String) -> String {
		guard let k = Data(base64Encoded: key), let nonce = nonce(counter),
		      let box = try? ChaChaPoly.seal(Data(plaintext.utf8), using: SymmetricKey(data: k), nonce: nonce)
		else { return "" }
		return (box.ciphertext + box.tag).base64EncodedString()
	}

	/// The plaintext, or "" if the frame doesn't authenticate.
	public static func open(_ key: String, _ counter: Double, _ sealed: String) -> String {
		guard let k = Data(base64Encoded: key), let data = Data(base64Encoded: sealed), data.count >= 16,
		      let nonce = nonce(counter),
		      let box = try? ChaChaPoly.SealedBox(nonce: nonce, ciphertext: data.prefix(data.count - 16), tag: data.suffix(16)),
		      let plain = try? ChaChaPoly.open(box, using: SymmetricKey(data: k))
		else { return "" }
		return String(decoding: plain, as: UTF8.self)
	}

	/// A pairing code: 25 characters (125 bits) of Crockford base32 in groups of 5, from the system's
	/// secure random generator.
	public static func newCode() -> String {
		let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
		var rng = SystemRandomNumberGenerator()
		var s = ""
		for i in 0..<25 {
			if i > 0 && i % 5 == 0 { s.append("-") }
			s.append(alphabet[Int(rng.next(upperBound: UInt32(32)))])
		}
		return s
	}

	private static func nonce(_ counter: Double) -> ChaChaPoly.Nonce? {
		guard counter >= 0, counter < 9_007_199_254_740_992 else { return nil }
		var bytes = [UInt8](repeating: 0, count: 12)
		var c = UInt64(counter).bigEndian
		withUnsafeBytes(of: &c) { for (i, b) in $0.enumerated() { bytes[4 + i] = b } }
		return try? ChaChaPoly.Nonce(data: bytes)
	}
}
