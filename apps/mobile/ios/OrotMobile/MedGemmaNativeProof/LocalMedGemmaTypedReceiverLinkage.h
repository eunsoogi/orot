#pragma once

// This header is included inside the private Apple runtime implementation only
// after the separate source+artifact profile authenticates the vendor header.
#include "LocalMedGemmaTypedReceiverTable.h"

#ifdef __cplusplus
#define OROT_TYPED_ABI_ASSERT static_assert
#else
#define OROT_TYPED_ABI_ASSERT _Static_assert
#endif

OROT_TYPED_ABI_ASSERT(kOrotToolQuiescenceUnconfirmedV2 == 3,
                      "Do not bind a receiver without the distinct undrained outcome");

// Only load function addresses. No receiver, callback, source/record, pending
// request, local permission, or tool result can be created by this metadata check.
static bool ReadTypedReceiverBindings(void *context, OrotLiteRTTypedReceiverV2Bindings *out) {
    if (!out)
        return false;
    memset(out, 0, sizeof *out);
    OrotLiteRTTypedReceiverV2Bindings bindings;
#define OROT_BIND_TYPED_RECEIVER(member, symbol)                                                   \
    do {                                                                                           \
        void *address = OwnedAddress(context, #symbol);                                            \
        OROT_TYPED_ABI_ASSERT(sizeof bindings.member == sizeof address, "Unexpected Apple ABI");   \
        if (!address)                                                                              \
            return false;                                                                          \
        memcpy(&bindings.member, &address, sizeof address);                                        \
    } while (0)
    OROT_BIND_TYPED_RECEIVER(create, litert_lm_orot_tool_receiver_create_v2);
    OROT_BIND_TYPED_RECEIVER(start, litert_lm_orot_tool_receiver_start_v2);
    OROT_BIND_TYPED_RECEIVER(cancel, litert_lm_orot_tool_receiver_cancel_v2);
    OROT_BIND_TYPED_RECEIVER(waitDrain, litert_lm_orot_tool_receiver_wait_drain_v2);
    OROT_BIND_TYPED_RECEIVER(replay, litert_lm_orot_tool_receiver_replay_v2);
    OROT_BIND_TYPED_RECEIVER(deleteQuiescent, litert_lm_orot_tool_receiver_delete_quiescent_v2);
    OROT_BIND_TYPED_RECEIVER(isFinal, litert_lm_stream_chunk_is_final);
    OROT_BIND_TYPED_RECEIVER(getText, litert_lm_stream_chunk_get_text);
    OROT_BIND_TYPED_RECEIVER(getError, litert_lm_stream_chunk_get_error);
#undef OROT_BIND_TYPED_RECEIVER
    *out = bindings;
    return true;
}

static inline bool VerifyTypedReceiverBindings(void *context) {
    OrotLiteRTTypedReceiverV2Bindings bindings;
    return ReadTypedReceiverBindings(context, &bindings);
}

#undef OROT_TYPED_ABI_ASSERT
