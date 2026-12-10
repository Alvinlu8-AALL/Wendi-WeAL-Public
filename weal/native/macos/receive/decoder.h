#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Copies bytes from the caller's explicitly supplied address space. The decoder
// never obtains a process handle or dereferences a WeChat address itself.
typedef int (*weal_read_bytes)(void *context, uint64_t address, void *output, size_t length);

typedef struct {
    uint32_t abi_version;
    uint32_t struct_size;
    const char *architecture;
    const char *slice_sha256;
    const char *build;
    uint32_t cpu_subtype;
    uint64_t image_base;
    uint64_t message_address;
    uint32_t receive_mode;
    uint64_t now_seconds;
    const char *account;
    weal_read_bytes read_bytes;
    void *read_context;
} weal_receive_request;

enum weal_receive_status {
    WEAL_RECEIVE_OK = 0,
    WEAL_RECEIVE_IGNORED = 1,
    WEAL_RECEIVE_UNSUPPORTED = 2,
    WEAL_RECEIVE_INVALID = 3,
    WEAL_RECEIVE_UNREADABLE = 4,
    WEAL_RECEIVE_BUFFER_SMALL = 5,
    WEAL_RECEIVE_INTERNAL = 6
};

// Legacy metadata for the original 270390 decode layout. Kept for ABI clients.
const char *weal_mac_receive_profile(void);

// Exact-image metadata for a decode layout, or NULL for an unknown combination.
// This does not inspect or load a process, and does not attest live capture or
// sending support. The returned string has static lifetime.
const char *weal_mac_receive_profile_for_image(const char *architecture, uint32_t cpu_subtype,
                                              const char *build, const char *slice_sha256);

// An OK result is one JSON event accepted by WeAL's existing OneBot receiver.
// output_length excludes the trailing NUL. Failure clears output and sets length
// to zero, except BUFFER_SMALL, which reports the required length.
// account must come from a separately verified login identity. Decoding a
// message's recipient cannot establish which account is currently logged in.
int weal_mac_receive_decode(const weal_receive_request *request, char *output,
                           size_t capacity, size_t *output_length);

// Decode only an explicitly selected private chat or room. Account and route
// checks precede every read of message content (including inline strings).
// The provider must keep the object and its strings stable for the whole call.
int weal_mac_receive_decode_chat(const weal_receive_request *request, const char *conversation,
                                char *output, size_t capacity, size_t *output_length);

// Route an incoming object whose chat is not known in advance. After validating
// its direction, recipient and conversation ID, ask whether that chat is in the
// capture scope. Only an explicit 1 allows reads of the message ID, time and body.
// The conversation string is borrowed for the duration of the callback.
typedef int (*weal_accept_chat)(void *context, const char *conversation);
int weal_mac_receive_decode_matching(const weal_receive_request *request, weal_accept_chat accept,
                                     void *context, char *output, size_t capacity, size_t *output_length);

// Exact 270645 own text: network sync (mode 1) or completed native send
// (mode 2). Storage-only event; never an incoming message or reply authority.
// Caller checks the separate sync permission before invoking this decoder.
int weal_mac_receive_sent_text_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *output_length);

// Exact 270645, network receive mode 1 only. Observed own messages become typed
// storage records; media bytes are never read and private XML is not exported. A card
// may contribute its existing visible title/reply projection. This is separate
// from the native mode-2 text-success observer and needs sync_sent_messages.
int weal_mac_receive_sent_message_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *output_length);

// Capture-only projection for the exact native layout. Also reads the outer
// msgsource after routing, and optionally returns weal_native_original (type,
// text) for subscription-scoped quote storage. The capture owner MUST remove
// that private field before publishing the event. No raw card XML crosses IPC.
int weal_mac_receive_capture_matching(const weal_receive_request *request, weal_accept_chat accept,
                                      void *context, int retain_original, char *output,
                                      size_t capacity, size_t *output_length);

// Capture-process-only image original extraction. The caller must already have
// explicit media permission. Routes before body reads, accepts native type 3
// only, and binds the extracted variants to the observed sender/server ID.
// The result contains PRIVATE weal_native_attachment credentials: NEVER send it
// through the event stream, diagnostics, or an IPC response. This is not a media
// capability declaration and does not start a download or pick native options.
int weal_mac_receive_image_original_matching(const weal_receive_request *request, weal_accept_chat accept,
                                             void *context, char *output, size_t capacity, size_t *output_length);

// Same private-output and explicit-permission rules, native type 43 on exact
// 270604/270645 only. Each video variant has its own file ID, AES key and byte length.
int weal_mac_receive_video_original_matching(const weal_receive_request *request, weal_accept_chat accept,
                                             void *context, char *output, size_t capacity, size_t *output_length);

// Exact 270604/270645, native type 49 and direct appmsg/type 6. Includes only the
// public filename beside PRIVATE credentials; same routing/permission rules.
int weal_mac_receive_file_original_matching(const weal_receive_request *request, weal_accept_chat accept,
                                            void *context, char *output, size_t capacity, size_t *output_length);

// Capture-only file decode. A non-NULL filename is supplied only after quote
// permission and the attachment permissions for that filename were confirmed.
// The private original is bound to the same parsed body, filename and route.
// NULL performs the ordinary attachment decode without retaining a quote body.
int weal_mac_receive_capture_file_matching(const weal_receive_request *request, weal_accept_chat accept,
                                           void *context, const char *authorized_file_name,
                                           char *output, size_t capacity, size_t *output_length);

// Exact 270604/270645, native type 47. Private public-CDN original URL and optional
// message digest, after routing/permission. Does not read any cache or key.
int weal_mac_receive_emoticon_original_matching(const weal_receive_request *request, weal_accept_chat accept,
                                                void *context, char *output, size_t capacity, size_t *output_length);

// Capture-only local-cache original selector for exact 270645 AppMsg 49/8.
// Scope and attachment consent are required. Keep this selector private.
// No XML, URL, original size, filename or attachment bytes leave the decoder.
int weal_mac_receive_app_emoticon_original_matching(const weal_receive_request *request, weal_accept_chat accept,
                                                    void *context, char *output, size_t capacity, size_t *output_length);

// Exact 270604/270645 type-34 inline audio. Routes before XML/audio reads.
// Copies complete original binary bytes separately from the private JSON
// metadata. Failure clears output lengths (BUFFER_SMALL reports required sizes).
// The caller must already have explicit voice permission. No native function
// or decoder is invoked, and no file/cache/network read occurs here.
int weal_mac_receive_voice_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *output_length,
    uint8_t *audio, size_t audio_capacity, size_t *audio_length);

// A private quote reference for an already admitted media original. The capture
// owner must first validate the actual media and both read/quote permissions.
// This copies the same object's full XML, outer source and original time, never
// audio bytes or a preview. It is not a media download or a public event.
// Exact 270645; the owner removes the private reference before IPC publication.
int weal_mac_receive_quote_reference_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, uint32_t native_type, char *output, size_t capacity, size_t *output_length);

// Match a provider-supplied original from the same captured login for a delayed
// reply. The result is a routing header only; a private body is never read.
// For rooms only the sender prefix is needed. The live-event age limit still
// applies to both decode entry points above.
int weal_mac_receive_original_header(const weal_receive_request *request, const char *conversation,
                                     uint64_t server_id, char *output, size_t capacity, size_t *output_length);

#ifdef __cplusplus
}
#endif
