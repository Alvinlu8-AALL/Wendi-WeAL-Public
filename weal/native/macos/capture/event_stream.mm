#import "event_stream.h"
#include <arpa/inet.h>
#include <cerrno>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

@implementation WEALCapturedEventStream {
    int _socket;
    dispatch_queue_t _writer;
    BOOL _closed;
    NSUInteger _pendingBytes, _pendingCount;
    uint32_t _header;
    size_t _used;
    NSMutableData *_input;
}
- (instancetype)initWithSocket:(int)socket peerPID:(pid_t)pid {
    if (!(self = [super init])) return nil;
    _socket = -1;
    _closed = YES;
    pid_t peer = 0;
    socklen_t length = sizeof(peer);
    uid_t user = 0;
    gid_t group = 0;
    sockaddr_storage address = {};
    socklen_t addressLength = sizeof(address);
    int kind = 0;
    socklen_t kindLength = sizeof(kind);
    if (pid < 2 || getsockopt(socket, SOL_LOCAL, LOCAL_PEERPID, &peer, &length) ||
        peer != pid || getpeereid(socket, &user, &group) || user != geteuid() ||
        getpeername(socket, reinterpret_cast<sockaddr *>(&address), &addressLength) || address.ss_family != AF_UNIX ||
        getsockopt(socket, SOL_SOCKET, SO_TYPE, &kind, &kindLength) || kind != SOCK_STREAM) return nil;
    int copy = fcntl(socket, F_DUPFD_CLOEXEC, 0), enabled = 1;
    if (copy < 0) return nil;
    int flags = fcntl(copy, F_GETFL);
    if (flags < 0 || fcntl(copy, F_SETFL, flags | O_NONBLOCK) ||
        setsockopt(copy, SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled))) {
        ::close(copy);
        return nil;
    }
    _socket = copy;
    _closed = NO;
    _writer = dispatch_queue_create("org.wendi.weal.captured-events", DISPATCH_QUEUE_SERIAL);
    return self;
}
- (void)dealloc {
    // Each queued block retains this object. Deallocation follows its last write.
    if (_socket >= 0) ::close(_socket);
}
- (BOOL)isClosed {
    @synchronized (self) { return _closed; }
}
- (int)socketDescriptor { return _socket; }
- (WEALCaptureRead)readPacket:(NSData **)packet {
    if (packet) *packet = nil;
    if ([self isClosed]) return WEALCaptureReadClosed;
    for (;;) {
        void *buffer = _input ? _input.mutableBytes : &_header;
        size_t length = _input ? _input.length : sizeof(_header);
        ssize_t count = recv(_socket, static_cast<uint8_t *>(buffer) + _used, length - _used, 0);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return WEALCaptureReadWaiting;
        if (count <= 0) { [self close]; return WEALCaptureReadClosed; }
        _used += static_cast<size_t>(count);
        if (_used != length) return WEALCaptureReadWaiting;
        _used = 0;
        if (!_input) {
            uint32_t size = ntohl(_header);
            if (!size || size > 262144) { [self close]; return WEALCaptureReadClosed; }
            _input = [NSMutableData dataWithLength:size];
        } else {
            if (packet) *packet = [_input copy];
            _input = nil;
            return WEALCaptureReadPacket;
        }
    }
}
- (void)close {
    @synchronized (self) { _closed = YES; }
    // Wake a blocked peer and poll without reusing a descriptor during a write.
    if (_socket >= 0) shutdown(_socket, SHUT_RDWR);
}
- (BOOL)writeFrame:(NSData *)frame {
    auto *bytes = static_cast<const uint8_t *>(frame.bytes);
    size_t remaining = frame.length;
    const auto deadline = NSProcessInfo.processInfo.systemUptime + 2.0;
    while (remaining && ![self isClosed]) {
        ssize_t sent = send(_socket, bytes, remaining, 0);
        if (sent > 0) {
            bytes += sent;
            remaining -= static_cast<size_t>(sent);
            continue;
        }
        if (sent < 0 && errno == EINTR) continue;
        if (sent >= 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) return NO;
        NSTimeInterval left = deadline - NSProcessInfo.processInfo.systemUptime;
        if (left <= 0) return NO;
        pollfd writable = {_socket, POLLOUT, 0};
        int ready = poll(&writable, 1, static_cast<int>(left * 1000) + 1);
        if (ready < 0 && errno == EINTR) continue;
        if (ready <= 0 || !(writable.revents & POLLOUT)) return NO;
    }
    return remaining == 0;
}
- (BOOL)enqueuePayload:(NSData *)payload event:(BOOL)event {
    NSUInteger size = payload.length + (event ? 1 : 0);
    if (!payload.length || size > 262144) { [self close]; return NO; }
    uint32_t length = htonl(static_cast<uint32_t>(size));
    NSMutableData *frame = [NSMutableData dataWithBytes:&length length:sizeof(length)];
    const uint8_t tag = 1;
    if (event) [frame appendBytes:&tag length:1];
    [frame appendData:payload];
    @synchronized (self) {
        if (_closed) return NO;
        if (_pendingCount >= 128 || frame.length > 2 * 1024 * 1024 - _pendingBytes) {
            [self close];
            return NO;
        }
        _pendingCount++;
        _pendingBytes += frame.length;
        dispatch_async(_writer, ^{
            @autoreleasepool {
                if (![self isClosed] && ![self writeFrame:frame]) [self close];
                @synchronized (self) {
                    self->_pendingCount--;
                    self->_pendingBytes -= frame.length;
                }
            }
        });
    }
    return YES;
}
- (BOOL)enqueueEvent:(NSData *)json { return [self enqueuePayload:json event:YES]; }
- (BOOL)enqueueControl:(NSDictionary *)value {
    if (![value isKindOfClass:NSDictionary.class] || ![NSJSONSerialization isValidJSONObject:value]) {
        [self close]; return NO;
    }
    return [self enqueuePayload:[NSJSONSerialization dataWithJSONObject:value options:0 error:nullptr] event:NO];
}
@end
