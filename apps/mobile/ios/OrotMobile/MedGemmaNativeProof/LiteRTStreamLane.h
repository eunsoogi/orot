#ifndef OROT_LITERT_STREAM_LANE
#define OROT_LITERT_STREAM_LANE

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// No application capability is inferred from admission to this transport.
typedef enum { LRBusy, LRStarted, LRStartFailed } LRStart;
typedef enum { LRPending, LRChunk, LRFinished, LRFailed, LRRetired, LRWrongOwner } LRPoll;

typedef bool (*LRStartNative)(void *handle, const char *message, uintptr_t token);
typedef void (*LRCancelNative)(void *handle);
typedef void (*LRDisposeNative)(void *handle);
typedef bool (*LRWaitNative)(void *handle);
typedef void (*LRReleaseLease)(void *lease);

// The caller transfers one retained lifetime owner (conversation, engine,
// artifact) only on LRStarted/LRStartFailed with a nonzero returned token.
typedef struct {
    void *conversation;
    void *retainedOwner;
    LRReleaseLease release;
} LRLease;

// One process-wide lane. Only the owning application actor may supply a native
// handle/approved message. The borrowed handle remains exclusively occupied
// through terminal acknowledgement and required serialized native teardown.
LRStart LRBegin(LRLease owned, const char *message, LRStartNative start, LRCancelNative cancel,
                LRWaitNative wait, uintptr_t *token);
// Retire presentation synchronously. Native control is a separate worker step.
bool LRRetire(uintptr_t token);
bool LRRequestNativeCancel(uintptr_t token);
bool LRConfirmQuiescent(uintptr_t token);
LRPoll LRTake(uintptr_t token, char *out, size_t capacity);
// Dispose and release the retained lease only after actual native quiescence.
// Passing NULL acknowledges a clean terminal; caller must already hold its
// own retained lease for the next exact correlated turn. Never for retired.

bool LRReleaseTerminal(uintptr_t token, LRDisposeNative dispose);

// Called only by the transport's callback adapter. Synchronously copies
// vendor-borrowed memory; performs no app callbacks, parsing, or SDK calls.
void LRFeed(uintptr_t token, const char *bytes, bool final, bool bad);
#endif
