#pragma once

#include "c/orot_tool_receiver_v2.h"

// Native implementation detail; never a public C or React Native module.
typedef struct {
    __typeof__(&litert_lm_orot_tool_receiver_create_v2) create;
    __typeof__(&litert_lm_orot_tool_receiver_start_v2) start;
    __typeof__(&litert_lm_orot_tool_receiver_cancel_v2) cancel;
    __typeof__(&litert_lm_orot_tool_receiver_wait_drain_v2) waitDrain;
    __typeof__(&litert_lm_orot_tool_receiver_replay_v2) replay;
    __typeof__(&litert_lm_orot_tool_receiver_delete_quiescent_v2) deleteQuiescent;
    __typeof__(&litert_lm_stream_chunk_is_final) isFinal;
    __typeof__(&litert_lm_stream_chunk_get_text) getText;
    __typeof__(&litert_lm_stream_chunk_get_error) getError;
} OrotLiteRTTypedReceiverV2Bindings;
