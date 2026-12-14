#pragma once

#import "LocalMedGemmaOrdinaryWorkerBridge.h"

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
#include <functional>
#include <string>

namespace orot::litert {
struct PublicLiteratureNativePending {
    uint64_t generation;
    uint64_t call;
    // Internal only; an opaque supplier owner, never a JS-visible value.
    const OrotToolReceiverV2 *receiver;
    std::string arguments;
};

// Constructed by the existing private Conversation transport, not exported as
// a TurboModule argument. The caller retains the exact staged decoder.
struct PublicLiteratureNativeProgram {
    std::string compiled_caption;
    std::string approved_schema;
    std::string owned_prompt;
    int max_tokens;
    LiteRtLmStreamCallback first_callback;
    std::shared_ptr<void> first_cookie;
    StagedDecoder decoder;
    std::shared_ptr<void> decoder_owner;
};

class PublicLiteratureNativeWorker;
using PublicLiteratureWorker = std::shared_ptr<PublicLiteratureNativeWorker>;
enum class PublicLiteratureWorkerOutcome { kVerifiedStop, kUnavailable, kCancelled };
using PublicLiteratureOffer = std::function<void(PublicLiteratureNativePending)>;
using PublicLiteratureFinished = std::function<void(PublicLiteratureWorkerOutcome)>;

// Completion is delivered off the JS/UI threads. These closures must post
// to the exact originating runtime and must reprove currentness on delivery.
PublicLiteratureWorker
StartPublicLiteratureNativeWorker(OrotLocalMedGemmaTypedSelectionWitness *_Nullable selection,
                                  PublicLiteratureNativeProgram program,
                                  PublicLiteratureOffer offer,
                                  PublicLiteratureFinished finished) noexcept;

// Only the canonical Graph publication path may supply this opaque object.
// Enqueueing does not mean replay succeeded: wait for the outcome callback.
bool CompletePublicLiteratureNativeWorker(const PublicLiteratureWorker &, uint64_t generation,
                                          uint64_t call, NativePublicLiteratureCompletion) noexcept;
void CancelPublicLiteratureNativeWorker(const PublicLiteratureWorker &) noexcept;
} // namespace orot::litert
#endif
