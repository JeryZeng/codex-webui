import Foundation
import NIOCore
import NIOPosix
import NIOSSH

private final class Handshake: ChannelInboundHandler {
    typealias InboundIn = Never
    private let auth: Authentication
    private var result: EventLoopPromise<Void>?

    init(_ auth: Authentication, result: EventLoopPromise<Void>) {
        self.auth = auth
        self.result = result
    }

    func userInboundEventTriggered(context: ChannelHandlerContext, event: Any) {
        if event is UserAuthSuccessEvent {
            result?.succeed(())
            result = nil
        }
    }

    func errorCaught(context: ChannelHandlerContext, error: Error) {
        result?.fail(auth.failure ?? error)
        result = nil
        context.close(promise: nil)
    }

    func channelInactive(context: ChannelHandlerContext) {
        result?.fail(auth.failure ?? TunnelError.disconnected)
        result = nil
        context.fireChannelInactive()
    }
}

public final class Tunnel {
    public let origin: URL
    public let cookie: HTTPCookie
    private let transport: Channel
    private let listener: Channel

    public var isActive: Bool { transport.isActive && listener.isActive }

    private init(transport: Channel, listener: Channel, token: String) throws {
        guard let port = listener.localAddress?.port,
              let origin = URL(string: "http://127.0.0.1:\(port)/"),
              let cookie = HTTPCookie(properties: [
                .name: "mobile_session", .value: token, .path: "/",
                .domain: "127.0.0.1", .discard: "TRUE",
                HTTPCookiePropertyKey("HttpOnly"): "TRUE"
              ]) else { throw TunnelError.unavailable }
        self.transport = transport
        self.listener = listener
        self.cookie = cookie
        self.origin = origin
        transport.closeFuture.whenComplete { _ in listener.close(promise: nil) }
    }

    public func close() {
        listener.close(promise: nil)
        transport.close(promise: nil)
    }

    deinit { close() }

    public static func connect(to destination: Destination, secret: Data) async throws -> Tunnel {
        try destination.validate()
        guard let port = Int(destination.port), let webPort = Int(destination.webPort) else {
            throw TunnelError.invalid
        }
        let auth = try Authentication(destination, secret: secret)
        let loop = MultiThreadedEventLoopGroup.singleton.next()
        let ready = loop.makePromise(of: Void.self)
        let client = ClientBootstrap(group: loop).connectTimeout(.seconds(12)).channelInitializer { channel in
            channel.eventLoop.makeCompletedFuture {
                let config = SSHClientConfiguration(userAuthDelegate: auth, serverAuthDelegate: auth)
                let ssh = NIOSSHHandler(role: .client(config), allocator: channel.allocator,
                                        inboundChildChannelInitializer: nil)
                try channel.pipeline.syncOperations.addHandler(ssh)
                try channel.pipeline.syncOperations.addHandler(Handshake(auth, result: ready))
            }
        }
        let transport: Channel
        do {
            transport = try await client.connect(host: destination.host, port: port).get()
        } catch {
            ready.fail(error)
            throw error
        }
        do {
            let timer = loop.scheduleTask(in: .seconds(15)) {
                ready.fail(TunnelError.timeout)
                transport.close(promise: nil)
            }
            defer { timer.cancel() }
            try await ready.futureResult.get()
            timer.cancel()
            try Task.checkCancellation()
            let token = UUID().uuidString
            // One event loop owns the SSH handler, the listener and all the relay pairs.
            let listener = try await ServerBootstrap(group: loop)
                .childChannelInitializer { local in
                    local.eventLoop.makeCompletedFuture {
                        let gate = RequestGate(token: token, transport: transport, port: webPort)
                        try local.pipeline.syncOperations.addHandler(gate)
                    }
                }.bind(host: "127.0.0.1", port: 0).get()
            do {
                return try Tunnel(transport: transport, listener: listener, token: token)
            } catch {
                listener.close(promise: nil)
                throw error
            }
        } catch {
            transport.close(promise: nil)
            throw error
        }
    }
}
