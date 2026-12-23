import Foundation
import XCTest
@testable import WebUITunnel

// Optional. Run only against the loopback test fixture in ios/Tests.
final class IntegrationTests: XCTestCase {
    func testLocalSSH() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let port = env["PROBE_SSH_PORT"], let fingerprint = env["PROBE_FINGERPRINT"],
              let web = env["PROBE_HTTP_PORT"] else { throw XCTSkip("No local SSH fixture") }
        var dest = Destination()
        dest.host = "127.0.0.1"
        dest.port = port
        dest.username = "mobile-test"
        dest.webPort = web
        let key = DeviceKey.generate()
        for pin in [nil, "incorrect"] {
            dest.fingerprint = pin
            do {
                let invalid = try await Tunnel.connect(to: dest, secret: key)
                invalid.close()
                XCTFail("Unverified connection succeeded")
            } catch TunnelError.verify(let actual) { XCTAssertNil(pin); XCTAssertEqual(actual, fingerprint) }
              catch TunnelError.changed { XCTAssertNotNil(pin) }
        }
        dest.fingerprint = fingerprint
        let tunnel = try await Tunnel.connect(to: dest, secret: key)
        defer { tunnel.close() }
        XCTAssertEqual(tunnel.origin.path, "/")
        let http = URLSession(configuration: .ephemeral)
        defer { http.invalidateAndCancel() }
        let url = tunnel.origin.appendingPathComponent("api/health")
        do {
            _ = try await http.data(from: url)
            XCTFail("Missing cookie did not block forwarding")
        } catch { XCTAssertTrue(tunnel.isActive) }
        let headers = HTTPCookie.requestHeaderFields(with: [tunnel.cookie])
        var request = URLRequest(url: url)
        request.allHTTPHeaderFields = headers
        let (data, _) = try await http.data(for: request)
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "ready")
        var upgrade = URLRequest(url: URL(string: "ws://127.0.0.1:\(tunnel.origin.port!)/ws")!)
        upgrade.allHTTPHeaderFields = headers
        let socket = http.webSocketTask(with: upgrade)
        socket.resume()
        defer { socket.cancel() }
        try await socket.send(.string("ping"))
        let reply = try await socket.receive()
        if case .string(let text) = reply { XCTAssertEqual(text, "pong") } else { XCTFail("Invalid reply") }
    }
}
