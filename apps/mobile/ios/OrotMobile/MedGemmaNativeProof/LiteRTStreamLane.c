#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#include "LiteRTStreamLane.h"
#include <pthread.h>
#include <string.h>

enum { ChunkCapacity = 4096, QueueCapacity = 32, TurnCapacity = 65536 };
typedef struct {
    size_t length;
    char text[ChunkCapacity];
} Entry;

static pthread_mutex_t api = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t state = PTHREAD_MUTEX_INITIALIZER;
static uintptr_t latestToken;
static struct {
    uintptr_t token;
    LRLease owned;
    LRCancelNative cancel;
    LRWaitNative wait;
    bool retired, cancelIssued, final, bad, sawData, terminalTaken, quiescent;
    size_t total;
    unsigned head, count;
    Entry queue[QueueCapacity];
} lane;

static void erase(void *value, size_t size) {
    volatile unsigned char *bytes = value;
    while (size--)
        *bytes++ = 0;
}

static void discard(void) {
    erase(lane.queue, sizeof(lane.queue));
    lane.head = lane.count = 0;
}

LRStart LRBegin(LRLease owned, const char *message, LRStartNative start, LRCancelNative cancel,
                LRWaitNative wait, uintptr_t *token) {
    if (!token)
        return LRStartFailed;
    *token = 0;
    if (!owned.conversation || !owned.retainedOwner || !owned.release || !message || !start ||
        !cancel || !wait)
        return LRStartFailed;
    pthread_mutex_lock(&api);
    pthread_mutex_lock(&state);
    if (lane.token || latestToken == UINTPTR_MAX) {
        pthread_mutex_unlock(&state);
        pthread_mutex_unlock(&api);
        return LRBusy;
    }
    uintptr_t current = ++latestToken;
    lane.token = current;
    lane.owned = owned;
    lane.cancel = cancel;
    lane.wait = wait;
    pthread_mutex_unlock(&state);
    bool started = start(owned.conversation, message, current);
    // On pre-start failure the public ABI promises no stream. Even then we
    // retain ownership until the worker positively fences native queued work.
    if (!started) {
        pthread_mutex_lock(&state);
        lane.bad = lane.final = true;
        discard();
        pthread_mutex_unlock(&state);
    }
    *token = current;
    pthread_mutex_unlock(&api);
    return started ? LRStarted : LRStartFailed;
}

bool LRRetire(uintptr_t token) {
    pthread_mutex_lock(&state);
    bool current = token && lane.token == token && !lane.retired && !lane.terminalTaken;
    if (current) {
        lane.retired = true;
        discard();
    }
    pthread_mutex_unlock(&state);
    return current;
}

bool LRRequestNativeCancel(uintptr_t token) {
    pthread_mutex_lock(&api);
    pthread_mutex_lock(&state);
    bool current =
        token && lane.token == token && lane.retired && !lane.final && !lane.cancelIssued;
    LRCancelNative cancel = current ? lane.cancel : NULL;
    void *handle = lane.owned.conversation;
    if (current)
        lane.cancelIssued = true;
    pthread_mutex_unlock(&state);
    if (cancel)
        cancel(handle);
    pthread_mutex_unlock(&api);
    return current;
}

bool LRConfirmQuiescent(uintptr_t token) {
    pthread_mutex_lock(&api);
    pthread_mutex_lock(&state);
    bool current =
        token && lane.token == token && lane.final && !lane.cancelIssued && !lane.quiescent;
    LRWaitNative wait = current ? lane.wait : NULL;
    void *handle = lane.owned.conversation;
    pthread_mutex_unlock(&state);
    // This may block. It must run on the exclusive worker, never callback/UI.
    // The public ABI permits only deletion after native cancel; do not call
    // wait in that case or treat a callback sentinel as permission to delete.
    bool confirmed = wait && wait(handle);
    if (confirmed) {
        pthread_mutex_lock(&state);
        lane.quiescent = true;
        pthread_mutex_unlock(&state);
    }
    pthread_mutex_unlock(&api);
    return confirmed;
}

void LRFeed(uintptr_t token, const char *bytes, bool final, bool bad) {
    pthread_mutex_lock(&state);
    if (!token || lane.token != token || lane.final) {
        pthread_mutex_unlock(&state);
        return;
    }
    if (final)
        lane.final = true;
    // The exact C SDK sends final metadata with NULL text, and serializes
    // nonfinal Message as JSON. Only the native adapter checks actual JSON.
    bad = bad || (final ? bytes != NULL : !bytes || !*bytes);
    // An incomplete/error packet can stop publication, but may not fabricate
    // the SDK terminal or release an occupied transport/handle.
    if (bad) {
        lane.bad = true;
        discard();
    }
    if (!lane.retired && !lane.bad && bytes && *bytes) {
        size_t n = strnlen(bytes, ChunkCapacity);
        if (n == ChunkCapacity || lane.count == QueueCapacity || n > TurnCapacity - lane.total) {
            lane.bad = true;
            discard();
        } else {
            lane.total += n;
            Entry *entry = &lane.queue[(lane.head + lane.count++) % QueueCapacity];
            entry->length = n + 1;
            memcpy(entry->text, bytes, n + 1);
            lane.sawData = true;
        }
    }
    pthread_mutex_unlock(&state);
}

LRPoll LRTake(uintptr_t token, char *out, size_t capacity) {
    pthread_mutex_lock(&state);
    LRPoll result = LRPending;
    if (!token || lane.token != token) {
        result = LRWrongOwner;
    } else if (lane.count) {
        Entry *entry = &lane.queue[lane.head];
        if (!out || capacity < entry->length) {
            lane.bad = true;
            discard();
        } else {
            memcpy(out, entry->text, entry->length);
            erase(entry, sizeof(*entry));
            lane.head = (lane.head + 1) % QueueCapacity;
            lane.count--;
            result = LRChunk;
        }
    } else if (lane.final && lane.quiescent && !lane.terminalTaken) {
        result = lane.retired ? LRRetired : (lane.bad || !lane.sawData) ? LRFailed : LRFinished;
        lane.terminalTaken = true;
    }
    pthread_mutex_unlock(&state);
    return result;
}

bool LRReleaseTerminal(uintptr_t token, LRDisposeNative dispose) {
    pthread_mutex_lock(&api);
    pthread_mutex_lock(&state);
    bool releasable = token && lane.token == token && lane.terminalTaken &&
                      (dispose || (!lane.retired && !lane.bad && lane.sawData));
    LRLease owned = lane.owned;
    pthread_mutex_unlock(&state);
    if (releasable) {
        if (dispose)
            dispose(owned.conversation);
        owned.release(owned.retainedOwner);
        pthread_mutex_lock(&state);
        erase(&lane, sizeof(lane));
        pthread_mutex_unlock(&state);
    }
    pthread_mutex_unlock(&api);
    return releasable;
}
#endif
