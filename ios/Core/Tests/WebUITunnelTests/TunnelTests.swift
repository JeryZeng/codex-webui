import XCTest
@testable import WebUITunnel

final class TunnelTests: XCTestCase {
    func testKeys() throws {
        let key = DeviceKey.generate()
        let publicKey = try DeviceKey.publicKey(key)
        XCTAssertTrue(publicKey.hasPrefix("ssh-ed25519 "))
        XCTAssertEqual(publicKey, try DeviceKey.publicKey(key))
        XCTAssertNotEqual(publicKey, try DeviceKey.publicKey(DeviceKey.generate()))
        XCTAssertEqual(try Authentication.fingerprint(DeviceKey.key(key).publicKey)?.count, 50)
    }

    func testCookieBoundary() {
        XCTAssertTrue(RequestGate.authorized("GET / HTTP/1.1\r\ncOoKie: a=b; mobile_session=abc", token: "abc"))
        for field in ["Cookie: mobile_session=abcd", "X-Cookie: mobile_session=abc",
                      "Cookie: stale_mobile_session=abc", "Origin: mobile_session=abc"] {
            XCTAssertFalse(RequestGate.authorized("GET / HTTP/1.1\r\n" + field, token: "abc"))
        }
    }

    func testValidation() throws {
        var config = Destination()
        XCTAssertThrowsError(try config.validate())
        config.host = "example.org"
        config.username = "developer"
        try config.validate()
        for port in ["0", "65536", "-1", ""] {
            config.port = port
            XCTAssertThrowsError(try config.validate())
        }
    }
}
