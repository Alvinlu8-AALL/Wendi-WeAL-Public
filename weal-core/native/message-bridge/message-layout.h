#pragma once
// Factory objects and task-owned value models are different native types.
// Keep their layouts separate: 4.2.1 changes both, but by different amounts.
// Exact-build layout selection; do not reuse factory offsets for task values.
struct FactoryMessageLayout {
    size_t recipient, type, body, server_id;
};
struct TaskValueLayout {
    size_t local_id, server_id, milliseconds, client_id, seconds;
};
static constexpr FactoryMessageLayout legacy_factory_layout{0xb0,0x118,0x758,0x148};
static constexpr TaskValueLayout legacy_task_value_layout{0x144,0x148,0x150,0x158,0x164};
static const FactoryMessageLayout& factory_message_layout() {
    // Selection stays behind core_fingerprint/core_operation_supported.
    // A future profile must supply a reviewed layout before it is enabled.
    static constexpr FactoryMessageLayout candidate{0xb0,0x118,0x6e8,0x148};
    if(core_profile_id==15)return candidate;
    return legacy_factory_layout;
}
static const TaskValueLayout& task_value_layout() { static constexpr TaskValueLayout candidate{0x114,0x118,0x120,0x128,0x134};return core_profile_id==15?candidate:legacy_task_value_layout; }

// Quote construction layout. Sending is independently gated until validated.
struct QuoteMessageLayout { size_t content_size, ready, source_size, original_id; };
static const QuoteMessageLayout& quote_message_layout(){
    static constexpr QuoteMessageLayout legacy{0x2f0,0x2e8,0x440,0x300};
    static constexpr QuoteMessageLayout candidate{0x2c0,0x2b8,0x3d0,0x300};
    return core_profile_id==15?candidate:legacy;
}
