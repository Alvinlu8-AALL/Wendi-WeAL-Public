#pragma once
#import <Foundation/Foundation.h>
#include "image_profile.h"
#include <string>

// Internal to the capture process. This is NOT an IPC API accepting credentials
// supplied by WeAL/a bot. The original-message adapter must obtain every
// field from the same authorized native original and establish its scope first.
// native_image.mm / native_video.mm / native_file.mm supply the reviewed
// 270604/270645 C2C subset. Origin names retain their introduction build; the
// prepared exact-image profile selects the ABI. Other originals still need
// their own adapters; a decoded XML field is not a native request option.
// PublicEmoticon270604 is consumed only by public_emoticon.mm, never by the
// native C2C implementation. Its URL/digest stay private in the capture process.
enum class WEALNativeAttachmentOrigin { Unspecified, Image270604, Video270604, File270604, PublicEmoticon270604, InlineVoice, CachedEmoticon270645 };
struct WEALNativeAttachment {
    WEALNativeAttachmentOrigin origin = WEALNativeAttachmentOrigin::Unspecified;
    uintptr_t imageBase = 0;
    NSDictionary *scope = nil;
    NSString *conversation = nil, *sender = nil, *serverID = nil;
    NSString *fileName = nil; // Public metadata, never a destination path.
    // Only PublicEmoticon270604 uses these. C2C fileID/aesKey remain empty;
    // a public URL must never be passed to the authenticated native downloader.
    NSString *publicURL = nil, *publicMD5 = nil;
    bool convertedEmoticon = false; // AppMsg 8 cache can be WXGF with a different raw digest.
    // Complete audio already carried by the original network message. This
    // owned copy is not a CDN request, cache lookup or fabricated recording.
    NSData *inlineAudio = nil;
    uint32_t voiceDurationMS = 0;
    uint32_t nativeType = 0;
    std::string fileID, aesKey;
    uint32_t fileType = 0;
    int32_t app = -1, business = 0, chatType = 0;
    uint64_t expectedBytes = 0;
};

// Code-only preflight before native initializers; no account or global reads.
bool wealPrepareNativeDownloadAtStartup(const WEALCaptureImage &image);

// Nonzero only after exact-image preflight includes the image/video adapters'
// evidence spans and the video read-only option table. Does not read an
// account, start capture or download anything.
// Optional for offline transport fixtures which omit the native download core.
uintptr_t wealNativeImageDownloadBase(void) __attribute__((weak_import));
uintptr_t wealNativeVideoDownloadBase(void) __attribute__((weak_import));
uintptr_t wealNativeFileDownloadBase(void) __attribute__((weak_import));

// Main thread. authorize must recheck the captured original, active subscription
// and media permission; it is called at submit, during work, and before delivery.
// A nonnil token means the local operation was admitted, NOT download success.
// completion is asynchronous on main, once, with immutable bytes or nil. No
// result path, AES key, or native diagnostic content leaves this component.
NSString *wealDownloadNativeAttachment(const WEALNativeAttachment &original, NSUInteger maxBytes,
    BOOL (^authorize)(void), void (^completion)(NSData *bytes));
// Revoke delivery immediately; asks native to cancel only under the same login.
// Retains callback and destination until native has released its task references.
void wealCancelNativeAttachment(NSString *token);
