import CryptoKit
import Foundation
import NIOCore
import NIOSSH

public struct Destination: Codable, Equatable, Sendable {
    public var host = ""
    public var port = "22"
    public var username = ""
    public var webPort = "8899"
    public var fingerprint: String?

    public init() {}

    public func validate() throws {
        guard !host.isEmpty, !host.contains(where: { $0.isWhitespace || "/@?#".contains($0) }),
              !username.isEmpty, !username.contains(where: { $0.isWhitespace }),
              let ssh = UInt16(port), ssh > 0, let web = UInt16(webPort), web > 0
        else { throw TunnelError.invalid }
    }
}

public enum TunnelError: LocalizedError {
    case invalid, verify(String), changed, rejected, disconnected, timeout, unavailable
    public var errorDescription: String? {
        switch self {
        case .invalid: return "请检查主机、用户名和端口。端口范围为 1 至 65535。"
        case .verify: return "首次连接需要核对主机指纹。"
        case .changed: return "SSH 主机指纹已变化，连接已阻止。请在服务器上核对指纹。"
        case .rejected: return "SSH 拒绝了设备公钥。请核对用户名和服务器上的授权。"
        case .disconnected: return "SSH 连接已断开。"
        case .timeout: return "连接超时，请检查网络和 SSH 服务。"
        case .unavailable: return "无法访问 WebUI，请确认目标端口和服务状态。"
        }
    }
}

public enum DeviceKey {
    public static func generate() -> Data { Curve25519.Signing.PrivateKey().rawRepresentation }

    static func key(_ bytes: Data) throws -> NIOSSHPrivateKey {
        .init(ed25519Key: try Curve25519.Signing.PrivateKey(rawRepresentation: bytes))
    }

    public static func publicKey(_ bytes: Data) throws -> String {
        String(openSSHPublicKey: try key(bytes).publicKey)
    }
}

// Both delegates are confined to the transport event loop.
final class Authentication: @unchecked Sendable, NIOSSHClientUserAuthenticationDelegate, NIOSSHClientServerAuthenticationDelegate {
    let destination: Destination
    private var key: NIOSSHPrivateKey?
    private(set) var failure: TunnelError?

    init(_ destination: Destination, secret: Data) throws {
        self.destination = destination
        key = try DeviceKey.key(secret)
    }

    static func fingerprint(_ key: NIOSSHPublicKey) -> String? {
        let fields = String(openSSHPublicKey: key).split(separator: " ")
        guard fields.count > 1, let raw = Data(base64Encoded: String(fields[1])) else { return nil }
        return "SHA256:" + Data(SHA256.hash(data: raw)).base64EncodedString()
            .replacingOccurrences(of: "=", with: "")
    }

    func validateHostKey(hostKey: NIOSSHPublicKey, validationCompletePromise promise: EventLoopPromise<Void>) {
        guard let pin = Self.fingerprint(hostKey) else { promise.fail(TunnelError.changed); return }
        guard destination.fingerprint == pin else {
            let error = destination.fingerprint == nil ? TunnelError.verify(pin) : .changed
            failure = error
            promise.fail(error)
            return
        }
        promise.succeed(())
    }

    func nextAuthenticationType(availableMethods methods: NIOSSHAvailableUserAuthenticationMethods,
                                nextChallengePromise promise: EventLoopPromise<NIOSSHUserAuthenticationOffer?>) {
        guard let key, methods.contains(.publicKey) else {
            failure = .rejected
            promise.fail(TunnelError.rejected)
            return
        }
        self.key = nil
        promise.succeed(.init(username: destination.username, serviceName: "ssh-connection",
                              offer: .privateKey(.init(privateKey: key))))
    }
}
