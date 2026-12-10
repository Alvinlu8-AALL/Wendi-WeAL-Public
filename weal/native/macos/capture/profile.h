#pragma once
#include "../receive/layout.h"
#include <array>

namespace weal::capture {
enum class Build { v270390, v270604, v270645, v270688 };
struct FunctionSpan { uintptr_t rva; size_t bytes; const char *sha256; };
struct LoginLayout {
    uintptr_t rootGlobal, rootTable, loginTable;
    size_t context, live, account;
    uintptr_t memoryGuard, endContext, finishContext;
    uintptr_t replacing, clearing, ending, installed;
    std::array<FunctionSpan, 5> functions;
};
struct Profile {
    Build build;
    const receive::Layout *receive;
    std::array<uint8_t, 16> uuid;
    uintptr_t networkCall, finalizer, contextGetter, contextVtable, accountAccessor;
    std::array<uint32_t, 3> finalizerPrefix, callPrefix, getterPrefix, accountPrefix;
    LoginLayout login;
};

// These profiles describe individually traced core capture/login paths.
// Outbound/contact/download bindings have their own version gate; a core
// profile is not a declaration that those services or deployment are ready.
inline constexpr Profile profiles[] = {
    {Build::v270390, &receive::layouts[0],
     {0xdc,0xb3,0x3d,0xf7,0x9e,0xbd,0x39,0x0f,0xa9,0xbe,0x0a,0xd0,0xeb,0x3c,0xdd,0x80},
     0x45bfba4, 0x45c0b2c, 0x4032264, 0x977ef70, 0x40390dc,
     {0x39496008,0x7100051f,0x7a400820}, {0xaa1303e0,0x52800021,0x940003e2},
     {0xf002e928,0xf9437500,0xd65f03c0}, {0xd10143ff,0xa90257f6,0xa9034ff4},
     {0x9d596e8,0x977ef70,0x9776ca0, 0x68,0x38,0x48,
      0x40940,0x3f5976c,0x3f5d738, 0x4044954,0x404325c,0x3f5b464,0x4044ca0,
      {{{0x4043244,252,"b794dff96377b85c31d825e2ada3f4bda048c3d05e42a2b91d48c01f975c8031"},
        {0x4044928,1288,"9a372ba53f2ffc96ad06abbe88a7929eff790cc81567750502cb854687ed4c85"},
        {0x3f5b39c,716,"85e0787a29c8edd2c01d0866a14c37539c60be50e5aa599212fb6884631f07a1"},
        {0x3f60528,16,"15f3d58db0886f01e613174f3dc5e0b021bb702314b6f0d307ae7af047e8aae0"},
        {0x3f5d708,8,"2e02ce83bdecbf84562d5066e58d856140cd6ab8956e72611d651442891e35be"}}}}},
    {Build::v270604, &receive::layouts[1],
     {0x4c,0x4c,0x44,0x78,0x55,0x55,0x31,0x44,0xa1,0x31,0x30,0xf3,0xf9,0x4d,0x8e,0xcc},
     0x40e523c, 0x40e5efc, 0x3c30574, 0x85ff708, 0x3c35c98,
     {0x39490008,0x2a280028,0x36000368}, {0xaa1303e0,0x52800021,0x94000330},
     {0xb0026f68,0xf9419900,0xd65f03c0}, {0xd10143ff,0xa90257f6,0xa9034ff4},
     {0x8a1d330,0x85ff708,0x85f63e0, 0x68,0x38,0x48,
      0x3670c,0x3b56b68,0x3b5a050, 0x3c4021c,0x3c3ec04,0x3b58380,0x3c40420,
      {{{0x3c3ebec,256,"1507d788bf35a9bbf0db13f8458ed0ff6fd27619a1c7323e380d6182b88202df"},
        {0x3c401ec,968,"771ad4572a9feadc35ee2213a13affd5d31d28433e7e05c224bd611ccf9d7dc6"},
        {0x3b582b4,728,"147109f74b4a926c01e3ea7a61b1d05661037b5e39f29df6b19b11646fe32bb8"},
        {0x3b5c948,12,"52a1090f9c0249e1f3cba22c70981788a8982aea3c32e586bcbe6004e65801bc"},
        {0x3b59f50,8,"2e02ce83bdecbf84562d5066e58d856140cd6ab8956e72611d651442891e35be"}}}}},
    // 270645: constructor 41f475c calls finalizer at 41f4cfc. Root constructor
    // 3d27bc8 writes 894c7e8; its +28 slot is 3d2f808, which uses getter-global
    // 8d7b5d0 and root +68. Login constructor 3c3f1c0 writes 8942e88; its
    // +00/+18 slots prove live +38/account +48. Lifecycle entries below are
    // direct BL sites with the original arguments; spans use LC_FUNCTION_STARTS.
    // Independently checked on disk only; no live login or capture validation.
    {Build::v270645, &receive::layouts[2],
     {0x4c,0x4c,0x44,0x63,0x55,0x55,0x31,0x44,0xa1,0xf1,0x1d,0x59,0x7d,0xb7,0x75,0x9c},
     0x41f4cfc, 0x41f59bc, 0x3d2a0e4, 0x894c7e8, 0x3d2f808,
     {0x39490008,0x2a280028,0x36000368}, {0xaa1303e0,0x52800021,0x94000330},
     {0xb0028288,0xf942e900,0xd65f03c0}, {0xd10143ff,0xa90257f6,0xa9034ff4},
     {0x8d7b5d0,0x894c7e8,0x8942e88, 0x68,0x38,0x48,
      0x3670c,0x3c427a8,0x3c45c90, 0x3d39e60,0x3d38848,0x3c43fc0,0x3d3a064,
      {{{0x3d38830,256,"8c787774a1c005996816e67934072659163a6ffe7e047cacf1ba662fb7c9c028"},
        {0x3d39e30,968,"99fa53ea21531a69e6449f6a93e7f32dfba22c5ddbcafb2cf961601c69470ac2"},
        {0x3c43ef4,728,"261312844628683a9a52254c055dcaa8b41488e55dbb820646cc3c44ff35376e"},
        {0x3c48588,12,"52a1090f9c0249e1f3cba22c70981788a8982aea3c32e586bcbe6004e65801bc"},
        {0x3c45b90,8,"2e02ce83bdecbf84562d5066e58d856140cd6ab8956e72611d651442891e35be"}}}}},
    // 270688: independently matched function spans and direct call/vtable links.
    // Root/login fields remain +68/+38/+48; runtime checks are still required.
    {Build::v270688, &receive::layouts[3],
     {0x4c,0x4c,0x44,0x68,0x55,0x55,0x31,0x44,0xa1,0xd3,0x8f,0xc6,0x15,0x62,0x25,0x9e},
     0x41f49bc, 0x41f567c, 0x3d29d24, 0x894c7e8, 0x3d2f448,
     {0x39490008,0x2a280028,0x36000368}, {0xaa1303e0,0x52800021,0x94000330},
     {0xd0028288,0xf942e900,0xd65f03c0}, {0xd10143ff,0xa90257f6,0xa9034ff4},
     {0x8d7b5d0,0x894c7e8,0x8942e88, 0x68,0x38,0x48,
      0x3670c,0x3c423e8,0x3c458d0, 0x3d39aa0,0x3d38488,0x3c43c00,0x3d39ca4,
      {{{0x3d38470,256,"4aaeb765c8044df650c2a1f499c68d1cb3b989694616ce57c501dc6865e205d4"},
        {0x3d39a70,968,"4ff74cda096d621ab075dce501523bc4998ad9a341fabca6fbd57f04901ae20b"},
        {0x3c43b34,728,"1f3849b9ea64711710fcdb6ca64fda20eea0e75d3ed52e2a1fed7056a61b8b0c"},
        {0x3c481c8,12,"52a1090f9c0249e1f3cba22c70981788a8982aea3c32e586bcbe6004e65801bc"},
        {0x3c457d0,8,"2e02ce83bdecbf84562d5066e58d856140cd6ab8956e72611d651442891e35be"}}}}}
};
}
