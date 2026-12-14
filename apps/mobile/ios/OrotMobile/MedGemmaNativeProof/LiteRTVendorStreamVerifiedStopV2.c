#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#include "LiteRTStreamLane.h"
#include "CLiteRTLM/CLiteRTLM.h"
#include <stdatomic.h>

static _Atomic(uintptr_t) latest_v2_terminal;

bool LRHasV2Terminal(uintptr_t token) { return token && atomic_load(&latest_v2_terminal) == token; }

extern bool LRIsBoundedJSONObject(const char *bytes);

// Use an opaque numeric callback cookie, not a freed owner pointer. Cookies
// are never reused. Vendor chunk strings are borrowed for this callback only.
static void receive(void *cookie, const LiteRtLmStreamChunk *chunk) {
    bool final = false;
    const char *message = NULL;
    const char *error = NULL;
    bool validFinal = litert_lm_stream_chunk_is_final(chunk, &final) == kLiteRtLmStatusOk;
    bool bad =
        !validFinal || litert_lm_stream_chunk_get_error(chunk, &error) != kLiteRtLmStatusOk ||
        error != NULL || litert_lm_stream_chunk_get_text(chunk, &message) != kLiteRtLmStatusOk;
    if (validFinal && !final && !LRIsBoundedJSONObject(message))
        bad = true;
    const uintptr_t token = (uintptr_t)cookie;
    LRFeed(token, message, validFinal && final, bad);
    if (validFinal && final) {
        uintptr_t seen = atomic_load(&latest_v2_terminal);
        while (seen < token && !atomic_compare_exchange_weak(&latest_v2_terminal, &seen, token)) {
        }
    }
}

static bool start(void *handle, const char *message, uintptr_t token) {
    return litert_lm_orot_conversation_send_verified_stop_stream_v2(
               handle, message, NULL, NULL, receive, (void *)token) == kLiteRtLmStatusOk;
}

static void cancel(void *handle) {
    // A returned status means only cancellation admission, never settlement.
    (void)litert_lm_conversation_cancel_process(handle);
}

static bool wait(void *handle) {
    return litert_lm_conversation_wait_until_done(handle) == kLiteRtLmStatusOk;
}

LRStart LRBeginVerifiedStopV2(LRLease owned, const char *admittedTurn, uintptr_t *token) {
    return LRBegin(owned, admittedTurn, start, cancel, wait, token);
}

static void dispose(void *handle) { litert_lm_conversation_delete(handle); }

bool LRDisposeVerifiedStopV2(uintptr_t token) { return LRReleaseTerminal(token, dispose); }
#endif
