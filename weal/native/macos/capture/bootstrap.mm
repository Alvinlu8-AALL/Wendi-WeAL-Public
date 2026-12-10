#import "bootstrap.h"
#import "native_sent_text.h"
#include <dlfcn.h>
#include <cstdlib>

extern "C" WEALCaptureSession *WEALCaptureBegin(int socket, pid_t companion, NSString *key,
                                               WEALCaptureLoginSnapshot loginSnapshot, bool initialQuiescent,
                                               weal::CallsiteResult *result) {
    return WEALCaptureBeginWithSender(socket, companion, key, loginSnapshot, nil, initialQuiescent, result);
}
extern "C" WEALCaptureSession *WEALCaptureBeginWithSender(int socket, pid_t companion, NSString *key,
    WEALCaptureLoginSnapshot loginSnapshot, id<WEALCaptureNativeSender> sender, bool initialQuiescent,
    weal::CallsiteResult *result) {
    if (result) *result = weal::CallsiteResult::invalid;
    if (!NSThread.isMainThread) return nil;
    static __weak WEALCaptureSession *active;
    WEALCaptureSession *previous = active;
    if (previous && !previous.closed) {
        if (result) *result = weal::CallsiteResult::occupied;
        return nil;
    }
    static id<WEALCaptureNativeSender> pinnedSender;
    static WEALCaptureSendGate *sendGate;
    if (sender && pinnedSender && sender != pinnedSender) return nil;
    if (sender && !sendGate) {
        sendGate = [[WEALCaptureSendGate alloc] initWithSender:sender snapshot:loginSnapshot];
        if (!sendGate) return nil;
        pinnedSender = sender;
    }
    WEALCaptureSession *session = [[WEALCaptureSession alloc] initWithSocket:socket peerPID:companion
        bootstrapKey:key loginSnapshot:loginSnapshot sendGate:sender ? sendGate : nil];
    if (!session || ![session start]) return nil;
    // A patched call outlives an IPC session. Keep its code resident even if
    // the external loader closes its original dlopen handle after disconnect.
    static void *resident = nullptr;
    if (!resident) {
        Dl_info image = {};
        if (!dladdr(reinterpret_cast<const void *>(&WEALCaptureBegin), &image) || !image.dli_fname ||
            !(resident = dlopen(image.dli_fname, RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE))) {
            [session close]; return nil;
        }
    }
    __weak WEALCaptureSession *weakSession = session;
    WEALNetworkMessage callback = ^(uintptr_t image, void *message, int mode, weal_read_bytes reader) {
        [weakSession receiveMessage:message image:image mode:mode reader:reader];
    };
    weal::CallsiteResult status;
    if (initialQuiescent) status = wealInstallNetworkCapture(callback);
    else status = wealSetNetworkCaptureObserver(callback) ? weal::CallsiteResult::installed : weal::CallsiteResult::unsupported;
    if (result) *result = status;
    if (status == weal::CallsiteResult::protectionRestore) std::abort();
    if (status != weal::CallsiteResult::installed) { [session close]; return nil; }
    wealStopNativeSentTextObserver();
    wealSetNativeSentTextObserver(^(uintptr_t image, void *message, weal_read_bytes reader) {
        [weakSession receiveSentMessage:message image:image reader:reader];
    });
    active = session;
    return session;
}
