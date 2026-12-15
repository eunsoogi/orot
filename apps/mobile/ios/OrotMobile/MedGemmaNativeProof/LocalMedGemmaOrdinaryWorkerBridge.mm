#import "LocalMedGemmaOrdinaryWorkerBridge.h"
#include "LocalMedGemmaRuntimeLinkage.h"

#include <atomic>
#include <limits>

#if (defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) && defined(OROT_LITERT_ORDINARY_TURN_OWNER)) ||     \
    OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#include "LocalMedGemmaOrdinaryTurnWorker.h"
#include "LocalMedGemmaEngineLease.h"
#include <string_view>

namespace {
struct CurrentOwner {
    __strong BOOL (^test)(void);
    static bool IsCurrent(void *context) {
        auto &owner = *static_cast<CurrentOwner *>(context);
        return owner.test && owner.test();
    }
};
} // namespace
#endif

BOOL OrotHasVerifiedLocalMedGemmaToolFrames(void) {
#if (defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) && defined(OROT_LITERT_ORDINARY_TURN_OWNER)) ||     \
    OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
    return orot::litert::LocalEngineLease::OwnsOrdinaryToolContinuationSetters();
#else
    return NO;
#endif
}

NSString *OrotRunVerifiedLocalMedGemmaTurn(NSString *text, BOOL isMessageEnvelope,
                                           BOOL (^isCurrent)(void)) {
#if (defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) && defined(OROT_LITERT_ORDINARY_TURN_OWNER)) ||     \
    OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
    @autoreleasepool {
        if ([NSThread isMainThread] || !isCurrent || !isCurrent())
            return nil;
        NSData *utf8 = [text dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
        if (!utf8 || !utf8.length || utf8.length > 16 * 1024)
            return nil;
        CurrentOwner context{[isCurrent copy]};
        const orot::model_install::RuntimeHashOwner witness{&context, CurrentOwner::IsCurrent};
        const auto result = orot::litert::RunOrdinaryLocalModelTurn(
            witness, std::string_view(static_cast<const char *>(utf8.bytes), utf8.length),
            isMessageEnvelope);
        if (result.state != orot::litert::OrdinaryTurnResult::complete || !witness.current())
            return nil;
        return [[NSString alloc] initWithBytes:result.verifiedReplyJSON.data()
                                        length:result.verifiedReplyJSON.size()
                                      encoding:NSUTF8StringEncoding];
    }
#else
    (void)text;
    (void)isMessageEnvelope;
    (void)isCurrent;
    return nil;
#endif
}

@interface OrotLocalMedGemmaTypedSelectionWitness ()
- (instancetype)initWithGeneration:(uint64_t)generation
                             check:(BOOL (^)(void))check
                            revoke:(void (^)(void))revoke;
- (BOOL)isCurrent;
- (BOOL)claimGeneration:(uint64_t)generation;
@end

@implementation OrotLocalMedGemmaTypedSelectionWitness {
    BOOL (^_check)(void);
    void (^_revoke)(void);
    std::atomic<bool> _retired;
    std::atomic<bool> _claimed;
}

- (instancetype)initWithGeneration:(uint64_t)generation
                             check:(BOOL (^)(void))check
                            revoke:(void (^)(void))revoke {
    self = [super init];
    if (self) {
        _generation = generation;
        _check = [check copy];
        _revoke = [revoke copy];
        _retired.store(false, std::memory_order_relaxed);
        _claimed.store(false, std::memory_order_relaxed);
    }
    return self;
}

- (BOOL)isCurrent {
    return !_retired.load(std::memory_order_acquire) && _check && _check() &&
           !_retired.load(std::memory_order_acquire);
}

- (BOOL)claimGeneration:(uint64_t)generation {
    return generation && generation == _generation && [self isCurrent] &&
           !_claimed.exchange(true, std::memory_order_acq_rel) && [self isCurrent];
}

- (void)retire {
    if (!_retired.exchange(true, std::memory_order_acq_rel) && _revoke)
        _revoke();
}
@end

OrotLocalMedGemmaTypedSelectionWitness *
OrotMakeLocalMedGemmaTypedSelectionWitness(BOOL (^isCurrent)(void), void (^retire)(void)) {
#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
    static std::atomic<uint64_t> sequence{0};
    if (!isCurrent || !retire || !isCurrent())
        return nil;
    auto previous = sequence.load(std::memory_order_relaxed);
    do {
        if (previous == std::numeric_limits<uint64_t>::max())
            return nil;
    } while (!sequence.compare_exchange_weak(previous, previous + 1, std::memory_order_relaxed));
    return [[OrotLocalMedGemmaTypedSelectionWitness alloc] initWithGeneration:previous + 1
                                                                        check:isCurrent
                                                                       revoke:retire];
#else
    (void)isCurrent;
    (void)retire;
    return nil;
#endif
}

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
namespace orot::litert {
namespace {
struct SelectedTypedLease {
    __strong OrotLocalMedGemmaTypedSelectionWitness *witness;

    static bool Current(const void *raw, uint64_t generation) noexcept {
        const auto &lease = *static_cast<const SelectedTypedLease *>(raw);
        return lease.witness.generation == generation && [lease.witness isCurrent];
    }
};
} // namespace

std::pair<TypedNativeContinuation::BeginStatus, std::shared_ptr<TypedNativeContinuation>>
BeginSelectedLocalMedGemmaTypedTurn(OrotLocalMedGemmaTypedSelectionWitness *selection,
                                    int max_output_tokens, const char *compiled_caption,
                                    const char *approved_schema, const char *owned_prompt,
                                    LiteRtLmStreamCallback callback,
                                    std::shared_ptr<void> cookie) noexcept {
    constexpr auto rejected = TypedNativeContinuation::BeginStatus::kRejected;
    if (!selection || [NSThread isMainThread] || ![selection isCurrent] || !compiled_caption ||
        !approved_schema || !owned_prompt || !callback || !cookie || max_output_tokens <= 0 ||
        max_output_tokens > 4096 || ![selection claimGeneration:selection.generation])
        return {rejected, {}};
    try {
        auto lease = std::make_shared<const SelectedTypedLease>(SelectedTypedLease{selection});
        auto result = TypedNativeContinuation::RegisterAndBeginInstalled(
            {std::move(lease), selection.generation, SelectedTypedLease::Current},
            max_output_tokens, compiled_caption, approved_schema, owned_prompt, callback,
            std::move(cookie));
        if (result.first == rejected)
            [selection retire];
        return result;
    } catch (...) {
        [selection retire];
        return {rejected, {}};
    }
}

TypedFinalReplay::Status
ResumeSelectedPublicLiteratureTurn(OrotLocalMedGemmaTypedSelectionWitness *selection,
                                   const std::shared_ptr<TypedNativeContinuation> &continuation,
                                   NativePublicLiteratureCompletion result, StagedDecoder decoder,
                                   std::shared_ptr<TypedFinalReplay> &quarantine) noexcept {
    if (!selection || [NSThread isMainThread] || ![selection isCurrent] || !continuation ||
        !continuation->MatchesGeneration(selection.generation))
        return TypedFinalReplay::Status::kRejected;
    return continuation->ConsumePublicLiteratureResult(std::move(result), decoder, quarantine);
}

TypedRetainedOffer::Retirement CloseSelectedLocalMedGemmaTypedTurn(
    OrotLocalMedGemmaTypedSelectionWitness *selection,
    std::shared_ptr<TypedNativeContinuation> &continuation) noexcept {
    if (!selection || !continuation || !continuation->MatchesGeneration(selection.generation))
        return TypedRetainedOffer::Retirement::kWrongSlot;
    [selection retire];
    continuation->Revoke();
    const auto outcome = continuation->CancelAndDrain();
    if (outcome == TypedRetainedOffer::Retirement::kReleased)
        continuation.reset();
    return outcome;
}
} // namespace orot::litert
#endif
