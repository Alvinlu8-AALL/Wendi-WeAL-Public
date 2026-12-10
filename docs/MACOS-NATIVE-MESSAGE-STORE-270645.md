# Native scheduler, stored send and text pages, build 270645

This is an independent static adaptation for the arm64 slice
`cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4`, UUID
`4C4C4463-5555-3144-A1F1-1D597DB7759C`. It has been compiled and exercised with
owned substitute functions and objects. It has **not** been run in WeChat and
does not establish a live history, contact, account or sending capability.

`capture/native_message_store.mm` implements the version-bound scheduler,
`MessageManager::get_messages_around`, and the client's complete text / quote
submission path. It does not open a database file or find database keys.
The implemented history page API copies native type 1
text. Other types retain route/ID headers with `content_omitted`, so recovering
text cannot implicitly read media or card XML. A nonzero previously observed
server ID is required; neither arbitrary history nor exhaustive history is
claimed. The caller must enforce per-chat history permission before submission.

## Static call and ownership evidence

The official `send_text_message` command's handler at `0x2511f74` obtains the
root at `0x2512600`, copies its scheduler at `0x2512608`, then submits its closure
at `0x2512724`. These establish the bootstrap used here:

| Function | Observed contract |
| --- | --- |
| `0x3d2a0e4` | Root from global `0x8d7b5d0` (the lifecycle supplies the root to this adapter). |
| `0x3d2afe4` | Copy retained scheduler pair from root `+0x290/+0x298`; increment owner `+8`. |
| `0x3d2a8b4` | Root vtable slot `+0x68`; retained login context from root `+0x68/+0x70`. |
| `0x3c43b90` | Copy retained registry pair from login context `+0x28/+0x30`. |
| `0x3c1f9b8` | Submit `(scheduler, SourceLocation*, function32*, labelNumber)`; return shared task via x8. |
| `0x3c1eef4` | Select existing scheduler `+0x10` co-scope; pass callback through `0x3c20868`. |
| `0x5d2b328` → `0x5d2af50` | Create a task using the co-scope's executor, allocator and stack defaults; retain/start it in that scope. |
| `0x5d26610` | Native task start creates a coroutine through `0x5d1d7f0`, then resumes via `0x5d1d990`. |
| `0x5d27184` | Invoke owned function target at vtable `+0x30` with no additional arguments; destroy it when the task finishes. |
| `0x5d29d84` | Co-scope stopped byte is at scope `+8+0xd1`; an absent/stopped scope would route to a dummy job. |

The adapter holds scheduler/context/registry shared ownership, then releases the
lifecycle lock **before** submitting the job. It never writes coroutine TLS.
This matters because `0x5d2be60` eventually calls `0x5d1e4c0`, which requires the
client's current coroutine. Calling the history function on an ordinary GCD
worker is not equivalent. Results are discarded if their captured login scope
ends or changes. Native scheduling/initialization races remain unverified on a
real client.

Native `shared_ptr` returns use hidden arm64 x8, despite the representation being
16 bytes; the ABI carrier has nontrivial destruction for that reason. The native
owner count uses the libc++ zero-based strong count. Last release invokes owner
vtable `+0x10` followed by its `__shared_weak_count` release stub at `0x67ff688`.

## History page

The compiled `get_messages_around` handler is `0x24e69f0`. It obtains the
MessageManager through `0x2368230` on the same retained registry. Its page call
at `0x24e7054` proves this signature:

```text
vector<Message> 0x2a11780(manager, const string* chat, uint64 anchor,
                        uint32 before, uint32 after, const Options*)
```

`Options` is 0x50 bytes, initialized by `0x41f43f8`. The returned vector owns its
messages; stride 0x260 is visible in the handler, and `0x23685c0` destroys every
message through its own vtable and then frees vector storage. The manager calls
`0x2b37608`, awaits the native task, and obtains its optional vector through
`0x2a4a294`. It also runs `0x2a09800` after retrieval, so this high-level lookup
may refresh native caches/observers; it is not a guaranteed side-effect-free DB
query.

Private projections use the independently traced Message→Info mapping at
`0x41f991c`: from `+0x18`, to `+0x30`, chat author `+0x48`, server ID `+0xe0`,
time `+0xfc`, content `+0x118`, source `+0x148`. These fields are not exposed as
live events or declared complete merely because a synthetic page was decoded.

## Complete client send and original-chat record

The current build uses the client's own queued send, rather than a CGI request
followed by a separate attempt to insert a chat record. The official command
handler at `0x2511f74` creates its text UI object through `0x692804`, fills type
`+0xe4`, recipient `+0x90` and body `+0x5a8`. Its scheduled closure at `0x2513708`
calls `0x29dcd50(manager, shared UI*)`. The adapter follows this same chain:

```text
29dcd50 → 29dcde8 → 29df0e0 → 29df730 → 2a1e250
    → 2a1f0d4 → native sender preparation
    → 28e0f00 → 2afc37c (initial local insertion)
    → 28db9c8 (client's sending pipeline)
```

The client's task factory at `0x28e566c` and Message constructor at `0x28e59b8`
supply its own account, timestamps and conversation ordering. The text completion
at `0x29426c0` sets Message state `+0x100` and server ID `+0xe0`, then calls
`0x28e09a0` → storage update `0x2b055c0` and observer notification `0x28d84dc`.
Thus local insertion, state updates and original-chat notifications belong to
the native send task; the adapter does not manufacture a sent-message event.

For a quote, the adapter retrieves the exact captured server ID through
`0x2a00440`, checks its chat / sender / type / timestamp, and uses `0x41f991c` to
create the client's retained MessageInfo. The real quote UI factory is
`0x402d07c(Info*, string*, Source*)`; the GUI call at `0x893ccc` confirms the
arguments. It fills type 49 / subtype 57, reply text and the native quote wrapper.
The native reply sender at `0x292e644` reads that same wrapper and calls
`0x4219bcc` to serialize the reference. This covers received text, quoted text,
image, voice, video, emoticon and file references. It uses the stored original
object, not a reconstructed substitute MessageInfo containing invented offsets.

`0x29dcd50` returns a local record result, **not** a server acknowledgement. Its
48-byte result owns an optional MessageKey via `+0x20/+0x28`; `0x2a20700` →
`0x4257c90` fills that key from the native Message. The private key contains chat,
creation time and local ID. The adapter's `native_id` is the unsigned 64-bit
combination `(created_at << 32) | local_id`, so a local ID reused by a different
date shard cannot collide. It is neither the CGI task ID nor a server ID.

Receipts use `0x29ea2f8(manager, chat*, local_id, created_at)` for that exact
outgoing record. They copy only routing, identity, state and server ID. State 1
with no server ID means queued; state 2 with a nonzero server ID means server
accepted; state 5 without a server ID means failed. Missing or different
records remain unknown. An accepted submission with a missing key is never
automatically resubmitted or retried through CGI. This does not promise recipient
delivery or reading.

`native_sender.mm` selects this stored-send API for 270645. Its pre-existing
270390 / 270604 CGI paths remain unchanged; this work does not claim original-chat
storage for those versions. The startup preflight checks 18 scheduler/history
spans and, independently, 38 stored-send spans. Stored-send mismatch does not
disable history; readiness is checked dynamically by the sender, so loader
preflight order does not falsely advertise availability.

## Successful locally sent text observation

`capture/native_sent_text.mm` observes the local TextSender's two calls to
`0x28e09a0` at `0x294323c` and `0x2943994`. Both pass the sender in x0, a
stack-held `shared<Message>` in x1, and 1 in w2 / w3. The caller increments the
Message owner before each call and releases it only after returning. The update
has no hidden x8 result and the caller consumes no returned register value.
The wrapper therefore calls the original function with the unchanged arguments
first, then synchronously observes the still-owned Message. It neither retains
the raw pointer beyond that call nor changes the original function's exception
behavior.

Successful branches write state 2 and server ID at `0x29427dc` / `0x29427e8` and
`0x2942e90` / `0x2942e98`; failed branches write state 5 at `0x2942908` and
`0x29435cc`. The scoped decoder accepts only type 1, state 2 and a nonzero server ID.
The session's sent-text decoder must additionally enforce the current account
and selected-chat scope before reading content. An observation represents the
client's successful own text, including manual Mac sends; it is a storage-sync
event, not incoming text that should trigger an automatic reply.

The startup hook verifies the complete 5,760-byte TextSender completion and
1,376-byte update function before redirecting either callsite. It is installed
after the stored-send fingerprints above, without an observer. Bootstrap binds
the callback to its weak capture session; stopping it returns to original-only
forwarding. A partial installation cannot enable the observer or be retried.
No observer means no message fields are read. Observer exceptions are contained
after the original update; native update exceptions propagate unchanged.

## Validation and remaining limits

`release-tools/mac-native-message-store-fixture.mm` uses only self-owned
substitute functions, shared owners, strings and vectors. It exercises private
and group incoming/outgoing text, native closure ownership, cancellation,
login replacement, exceptions and vector destruction. The stored-send cases
cover 16 submissions (plain text and seven quote-source types, each in private
and group chats), 64 receipt state/binding observations, and native object/result
destruction. `mac-native-send-fixture.mm` checks the real sender's asynchronous
submission, receipt polling, duplicate suppression and full-width uint64 server
IDs with substitute stored-send functions: 90 checks without media inputs.
The media decoder → gate → quote fixture supplies 10 real decoded synthetic
references and passes 92 decoder checks and 191 sender/gate checks.

Arm64 and x86_64 source checks pass with `-Wall -Wextra -Werror`; x86_64 preparation
returns unsupported. The external record is
`macOS-validation/native-database-270645-20261209/stored-send-validation.json`;
the media integration record is its sibling
`stored-send-media-quotes/result.json`. The static spans and hashes are saved in
`native-message-store-functions.json`, `native-stored-send-functions.json`, and
their pinned source includes. The earlier `scheduler-history-validation.json`
records the earlier history-only source revision.

`mac-native-sent-text-fixture.mm` hashes the exact disk program spans as data but
executes only its own substitute update and Message. It verifies both callsites,
changed-code rejection, partial startup, original-first ordering, no-observer
reads, success/queued/failure states, missing server ID, a different native type,
and both Objective-C/C++ observer exceptions. The original function's own
exception propagates. Its native-code evidence is `native-sent-text-static.json`
and its fixture/source record is `native-sent-text-validation.json` in the same
external directory. The fixture does not install real instruction patches.

These checks establish the implementation's owned-object behavior and static
call/ownership evidence. They do not validate a running client's scheduler,
account transitions, database response, chat display or network acceptance.
No real process, login, chat, database or IPC was accessed. Live loading and an
authorized real conversation remain separate acceptance work.
