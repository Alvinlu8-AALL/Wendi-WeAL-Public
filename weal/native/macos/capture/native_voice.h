#pragma once
#import "native_download.h"
#import "network_capture.h"
#import "../session/media.h"
#import "../voice-format.h"

inline bool wealNativeVoiceOriginalValid(const WEALNativeAttachment &original) {
    return original.origin == WEALNativeAttachmentOrigin::InlineVoice && original.nativeType == 34 &&
        original.imageBase && wealNetworkInlineVoiceBase && original.imageBase == wealNetworkInlineVoiceBase() &&
        original.inlineAudio.length && original.expectedBytes == original.inlineAudio.length &&
        original.voiceDurationMS > 0 && original.voiceDurationMS <= 60000 &&
        !original.fileName && !original.publicURL && !original.publicMD5 && original.fileID.empty() && original.aesKey.empty() &&
        wealVoiceContainer(original.inlineAudio) != nil;
}
inline bool wealNativeVoiceAttachment(NSDictionary *decoded, NSData *audio, NSDictionary *scope,
                                      uintptr_t imageBase, WEALNativeAttachment &output) {
    output = {};
    if (![decoded[@"native_type"] isEqual:@34]) return false;
    NSDictionary *event = wealMediaEvent(decoded, scope), *fields = decoded[@"weal_native_voice"];
    if (!event || ![fields isKindOfClass:NSDictionary.class] || ![fields[@"size"] isEqual:@(audio.length)] ||
        ![fields[@"mime"] isEqual:wealVoiceContainer(audio)]) return false;
    WEALNativeAttachment original;
    original.origin = WEALNativeAttachmentOrigin::InlineVoice; original.nativeType = 34;
    original.scope = [scope copy]; original.imageBase = imageBase;
    original.conversation = [event[@"target_id"] copy]; original.sender = [event[@"sender_wxid"] copy];
    original.serverID = [event[@"message_id"] copy]; original.inlineAudio = [audio copy];
    original.expectedBytes = audio.length; original.voiceDurationMS = [fields[@"duration_ms"] unsignedIntValue];
    if (!wealNativeVoiceOriginalValid(original)) return false;
    output = original; return true;
}
