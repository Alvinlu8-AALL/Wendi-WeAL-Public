#pragma once
#import "session.h"

// Entry for a separately approved in-process loader. No injection/launch/signing
// is performed here. The loader supplies its own authenticated socket and a
// native login lifecycle provider. initialQuiescent is an explicit assertion
// that no thread has executed/can execute the target code page during install.
// It must never be set merely because a connection or subscription is new.
// Reconnect uses false and rebinds an existing healthy observer without a patch.
// On protectionRestore the caller MUST abort startup. Installed forwarding code
// is pinned for process lifetime even after the returned session is closed.
extern "C" WEALCaptureSession *WEALCaptureBegin(int socket, pid_t companion, NSString *bootstrapKey,
                                               WEALCaptureLoginSnapshot loginSnapshot, bool initialQuiescent,
                                               weal::CallsiteResult *result);

// Optional native-send binding. It must be the same object on reconnect; its
// process-lifetime deduplication gate survives closed sockets. Passing nil keeps
// receive-only behavior. No official WeChat sender is supplied by this release.
extern "C" WEALCaptureSession *WEALCaptureBeginWithSender(int socket, pid_t companion, NSString *bootstrapKey,
    WEALCaptureLoginSnapshot loginSnapshot, id<WEALCaptureNativeSender> sender, bool initialQuiescent,
    weal::CallsiteResult *result);
