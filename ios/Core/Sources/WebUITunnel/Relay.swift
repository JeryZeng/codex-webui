import Foundation
import NIOCore
import NIOSSH

// Require a capability on the first HTTP request of every loopback TCP connection.
// Unauthenticated clients never get an SSH channel, even if they discover the port.
final class RequestGate: ChannelInboundHandler, RemovableChannelHandler {
    typealias InboundIn = ByteBuffer
    private let token: String
    private let transport: Channel
    private let port: Int
    private var buffer = Data()
    private var opening = false
    private var timer: Scheduled<Void>?

    init(token: String, transport: Channel, port: Int) {
        self.token = token
        self.transport = transport
        self.port = port
    }

    static func authorized(_ header: String, token: String) -> Bool {
        header.components(separatedBy: "\r\n").dropFirst().contains { line in
            guard let colon = line.firstIndex(of: ":"), line[..<colon].lowercased() == "cookie" else { return false }
            return line[line.index(after: colon)...].split(separator: ";").contains {
                $0.trimmingCharacters(in: .whitespaces) == "mobile_session=\(token)"
            }
        }
    }

    func handlerAdded(context: ChannelHandlerContext) {
        let channel = context.channel
        timer = context.eventLoop.scheduleTask(in: .seconds(15)) { channel.close(promise: nil) }
    }

    func handlerRemoved(context: ChannelHandlerContext) { timer?.cancel() }

    func channelRead(context: ChannelHandlerContext, data: NIOAny) {
        let local = context.channel
        buffer.append(contentsOf: unwrapInboundIn(data).readableBytesView)
        guard buffer.count < 2_097_152 else { local.close(promise: nil); return }
        guard !opening else { return }
        guard let end = buffer.range(of: Data([13, 10, 13, 10]))?.lowerBound else {
            if buffer.count > 65536 { local.close(promise: nil) }
            return
        }
        guard end <= 65536, let address = local.remoteAddress, transport.isActive,
              Self.authorized(String(decoding: buffer[..<end], as: UTF8.self), token: token),
              let handler = try? transport.pipeline.syncOperations.handler(type: NIOSSHHandler.self)
        else { local.close(promise: nil); return }
        opening = true
        local.setOption(ChannelOptions.autoRead, value: false).whenFailure { _ in local.close(promise: nil) }
        let target = SSHChannelType.DirectTCPIP(targetHost: "127.0.0.1", targetPort: port, originatorAddress: address)
        let opened = local.eventLoop.makePromise(of: Channel.self)
        handler.createChannel(opened, channelType: .directTCPIP(target)) { remote, _ in
            remote.eventLoop.makeCompletedFuture {
                try remote.pipeline.syncOperations.addHandler(FromSSH(peer: local))
            }
        }
        opened.futureResult.whenComplete { result in
            guard case let .success(remote) = result else { local.close(promise: nil); return }
            guard local.isActive else { remote.close(promise: nil); return }
            do {
                let forward = ToSSH(peer: remote)
                try local.pipeline.syncOperations.addHandler(forward)
                local.pipeline.syncOperations.removeHandler(self, promise: nil)
                forward.send(local.allocator.buffer(bytes: self.buffer))
                self.buffer.removeAll()
                local.setOption(ChannelOptions.autoRead, value: true).whenFailure { _ in local.close(promise: nil) }
            } catch {
                local.close(promise: nil)
                remote.close(promise: nil)
            }
        }
    }
}

private protocol Relay: ChannelInboundHandler { var peer: Channel { get } }

extension Relay {
    func channelInactive(context: ChannelHandlerContext) { peer.close(promise: nil) }
    func errorCaught(context: ChannelHandlerContext, error: Error) { context.close(promise: nil) }
    func channelWritabilityChanged(context: ChannelHandlerContext) {
        let channel = context.channel
        peer.setOption(ChannelOptions.autoRead, value: channel.isWritable)
            .whenFailure { _ in channel.close(promise: nil) }
    }
}

private final class ToSSH: Relay {
    typealias InboundIn = ByteBuffer
    let peer: Channel
    init(peer: Channel) { self.peer = peer }
    func send(_ buffer: ByteBuffer) {
        let frame = SSHChannelData(type: .channel, data: .byteBuffer(buffer))
        peer.writeAndFlush(frame, promise: nil)
    }
    func channelRead(context: ChannelHandlerContext, data: NIOAny) { send(unwrapInboundIn(data)) }
}

private final class FromSSH: Relay {
    typealias InboundIn = SSHChannelData
    let peer: Channel
    init(peer: Channel) { self.peer = peer }
    func channelRead(context: ChannelHandlerContext, data: NIOAny) {
        guard case .byteBuffer(let bytes) = unwrapInboundIn(data).data else { return }
        peer.writeAndFlush(bytes, promise: nil)
    }
}
