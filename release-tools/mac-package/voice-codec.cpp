// One-shot voice conversion process. Owns no account, path or network handle.
// SILK core provenance/license: weal-core/native/silk/SOURCE.json and Skype-LICENSE.txt.
#include <AudioToolbox/AudioToolbox.h>
#include "SKP_Silk_SDK_API.h"
#include <algorithm>
#include <array>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>
#include <unistd.h>

namespace {
constexpr uint32_t Magic = 0x43525657, Rate = 16000, Frame = 320;
constexpr size_t MaxSamples = Rate * 60, MaxEncoded = 512 * 1024;
constexpr unsigned char Header[] = {'#','!','S','I','L','K','_','V','3'};
struct Request { uint32_t magic, version, operation, sampleRate, bytes; };
struct Response { uint32_t magic, version, status, sampleRate, samples, bytes; };
static_assert(sizeof(Request) == 20 && sizeof(Response) == 24);
bool transfer(int fd, void *bytes, size_t count, bool output) {
    auto *p = static_cast<unsigned char *>(bytes);
    while (count) {
        ssize_t n = output ? write(fd, p, count) : read(fd, p, count);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return false;
        p += n; count -= static_cast<size_t>(n);
    }
    return true;
}
bool encodeSilk(const std::vector<int16_t> &pcm, std::vector<unsigned char> &result, unsigned frames = 1) {
    if (!frames || frames > 5 || pcm.empty() || pcm.size() > MaxSamples || pcm.size() % (Frame * frames)) return false;
    int size = 0;
    if (SKP_Silk_SDK_Get_Encoder_Size(&size) || size <= 0) return false;
    std::vector<unsigned char> state(size);
    SKP_SILK_SDK_EncControlStruct control{};
    if (SKP_Silk_SDK_InitEncoder(state.data(), &control)) return false;
    control.API_sampleRate = Rate; control.maxInternalSampleRate = Rate;
    control.packetSize = Frame * frames; control.bitRate = 24000; control.complexity = 2;
    result = {2}; result.insert(result.end(), std::begin(Header), std::end(Header));
    for (size_t at = 0; at < pcm.size(); at += Frame) {
        std::array<unsigned char, 1024> packet{};
        int16_t count = packet.size();
        if (SKP_Silk_SDK_Encode(state.data(), &control, pcm.data() + at, Frame, packet.data(), &count) || count < 0 || count > 1024) return false;
        if (!count) continue;
        result.push_back(static_cast<unsigned char>(count)); result.push_back(static_cast<unsigned char>(count >> 8));
        result.insert(result.end(), packet.begin(), packet.begin() + count);
        if (result.size() > MaxEncoded) return false;
    }
    return result.size() > sizeof(Header) + 3;
}
bool decodeSilk(const std::vector<unsigned char> &silk, std::vector<int16_t> &pcm) {
    size_t at = !silk.empty() && silk[0] == 2 ? 1 : 0;
    if (silk.size() <= at + sizeof(Header) + 2 || silk.size() > MaxEncoded || std::memcmp(silk.data() + at, Header, sizeof(Header))) return false;
    at += sizeof(Header);
    int size = 0;
    if (SKP_Silk_SDK_Get_Decoder_Size(&size) || size <= 0) return false;
    std::vector<unsigned char> state(size);
    if (SKP_Silk_SDK_InitDecoder(state.data())) return false;
    SKP_SILK_SDK_DecControlStruct control{}; control.API_sampleRate = Rate;
    pcm.clear();
    while (at < silk.size()) {
        if (silk.size() - at < 2) return false;
        size_t count = silk[at] | size_t(silk[at + 1]) << 8; at += 2;
        // Standard SDK files may terminate with a signed -1 packet length.
        if (count == 0xffff) return at == silk.size() && !pcm.empty();
        if (!count || count > 1024 || count > silk.size() - at) return false;
        unsigned frames = 0;
        do {
            std::array<int16_t, 960> output{};
            int16_t samples = output.size();
            // Avoid the optional upstream TOC helper's uninitialized field;
            // use initialized decoder state and the actual decoded frames.
            if (++frames > 5 || SKP_Silk_SDK_Decode(state.data(), &control, 0, silk.data() + at,
                static_cast<int>(count), output.data(), &samples) || samples != Frame || pcm.size() + samples > MaxSamples) return false;
            pcm.insert(pcm.end(), output.begin(), output.begin() + samples);
        } while (control.moreInternalDecoderFrames);
        if (control.framesPerPacket != static_cast<int>(frames)) return false;
        at += count;
    }
    return !pcm.empty();
}
OSStatus readMemory(void *context, SInt64 position, UInt32 requested, void *buffer, UInt32 *actual) {
    const auto &bytes = *static_cast<const std::vector<unsigned char> *>(context);
    if (position < 0 || static_cast<uint64_t>(position) > bytes.size()) return kAudioFilePositionError;
    *actual = static_cast<UInt32>(std::min<size_t>(requested, bytes.size() - position));
    std::memcpy(buffer, bytes.data() + position, *actual); return noErr;
}
SInt64 memorySize(void *context) { return static_cast<const std::vector<unsigned char> *>(context)->size(); }
bool decodeAMR(std::vector<unsigned char> &bytes, std::vector<int16_t> &pcm) {
    constexpr unsigned char header[] = {'#','!','A','M','R','\n'};
    constexpr size_t packetBytes[] = {13,14,16,18,20,21,27,32,6,0,0,0,0,0,0,1};
    if (bytes.size() <= sizeof(header) || bytes.size() > MaxEncoded || std::memcmp(bytes.data(), header, sizeof(header))) return false;
    unsigned packets = 0;
    for (size_t at = sizeof(header); at < bytes.size();) {
        unsigned toc = bytes[at], type = (toc >> 3) & 15;
        size_t count = packetBytes[type];
        if ((toc & 0x83) || !count || count > bytes.size() - at || ++packets > 3000) return false;
        at += count;
    }
    AudioFileID file = nullptr;
    if (AudioFileOpenWithCallbacks(&bytes, readMemory, nullptr, memorySize, nullptr, kAudioFileAMRType, &file)) return false;
    struct CloseFile { AudioFileID value; ~CloseFile() { AudioFileClose(value); } } closeFile{file};
    AudioStreamBasicDescription source{}; UInt32 size = sizeof(source);
    if (AudioFileGetProperty(file, kAudioFilePropertyDataFormat, &size, &source) ||
        source.mFormatID != kAudioFormatAMR || source.mChannelsPerFrame != 1 || source.mSampleRate != 8000) return false;
    ExtAudioFileRef decoder = nullptr;
    if (ExtAudioFileWrapAudioFileID(file, false, &decoder)) return false;
    struct CloseDecoder { ExtAudioFileRef value; ~CloseDecoder() { ExtAudioFileDispose(value); } } closeDecoder{decoder};
    AudioStreamBasicDescription output{};
    output.mSampleRate = Rate; output.mFormatID = kAudioFormatLinearPCM;
    output.mFormatFlags = kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked;
    output.mBytesPerPacket = output.mBytesPerFrame = 2; output.mFramesPerPacket = 1;
    output.mChannelsPerFrame = 1; output.mBitsPerChannel = 16;
    if (ExtAudioFileSetProperty(decoder, kExtAudioFileProperty_ClientDataFormat, sizeof(output), &output)) return false;
    pcm.clear();
    for (;;) {
        std::array<int16_t, 4096> frame{}; UInt32 samples = frame.size();
        AudioBufferList buffers{1, {{1, sizeof(frame), frame.data()}}};
        if (ExtAudioFileRead(decoder, &samples, &buffers) || pcm.size() + samples > MaxSamples) return false;
        if (!samples) break;
        pcm.insert(pcm.end(), frame.begin(), frame.begin() + samples);
    }
    return pcm.size() == size_t(packets) * Frame;
}
int selfTest() {
    unsigned checks = 0;
    auto check = [&](bool value) { if (value) ++checks; return value; };
    std::vector<int16_t> input(Rate), restored;
    for (size_t i = 0; i < input.size(); ++i) input[i] = static_cast<int16_t>(12000 * std::sin(i * 440 * 6.283185307179586 / Rate));
    std::vector<unsigned char> silk;
    for (unsigned frames : {1U, 2U, 5U}) {
        if (!check(encodeSilk(input, silk, frames)) || !check(decodeSilk(silk, restored)) || !check(restored.size() == input.size())) return 1;
        double power = 0; for (auto sample : restored) power += double(sample) * sample;
        if (!check(std::sqrt(power / restored.size()) > 1000)) return 1;
    }
    auto standard = silk; standard.erase(standard.begin()); standard.insert(standard.end(), {255, 255});
    if (!check(decodeSilk(standard, restored) && restored.size() == input.size())) return 1;
    silk.pop_back(); if (!check(!decodeSilk(silk, restored))) return 1;
    std::vector<unsigned char> amr{'#','!','A','M','R','\n'};
    for (unsigned i = 0; i < 50; ++i) amr.push_back(0x7c); // Complete AMR no-data frames, synthesized locally.
    bool amrAvailable = decodeAMR(amr, restored);
    if (amrAvailable && !check(restored.size() == Rate)) return 1;
    std::printf("{\"checks\":%u,\"silk\":true,\"amr\":%s,\"synthetic_only\":true}\n", checks, amrAvailable ? "true" : "false");
    return 0;
}
int run() {
    Request request{}; Response response{Magic, 1, 1, Rate, 0, 0};
    if (!transfer(STDIN_FILENO, &request, sizeof(request), false)) return 2;
    bool encoding = request.operation == 1;
    if (request.magic != Magic || request.version != 1 || request.sampleRate != Rate || !request.bytes ||
        (encoding ? request.bytes > MaxSamples * 2 || request.bytes % (Frame * 2) :
        (request.operation != 2 && request.operation != 3) || request.bytes > MaxEncoded)) return 2;
    std::vector<unsigned char> encoded; std::vector<int16_t> pcm;
    if (encoding) pcm.resize(request.bytes / 2); else encoded.resize(request.bytes);
    if (!transfer(STDIN_FILENO, encoding ? static_cast<void *>(pcm.data()) : static_cast<void *>(encoded.data()), request.bytes, false)) return 2;
    unsigned char extra = 0;
    ssize_t count; do { count = read(STDIN_FILENO, &extra, 1); } while (count < 0 && errno == EINTR);
    if (count != 0) return 2;
    bool success = encoding ? encodeSilk(pcm, encoded) : request.operation == 2 ? decodeSilk(encoded, pcm) : decodeAMR(encoded, pcm);
    if (success) { response.status = 0; response.samples = pcm.size(); response.bytes = encoding ? encoded.size() : pcm.size() * 2; }
    if (!transfer(STDOUT_FILENO, &response, sizeof(response), true)) return 3;
    if (success && !transfer(STDOUT_FILENO, encoding ? static_cast<void *>(encoded.data()) : static_cast<void *>(pcm.data()), response.bytes, true)) return 3;
    return success ? 0 : 2;
}
}
int main(int argc, char **argv) {
    try { if (argc == 2 && !std::strcmp(argv[1], "--self-test")) return selfTest(); return argc == 1 ? run() : 2; }
    catch (...) { return 3; }
}
