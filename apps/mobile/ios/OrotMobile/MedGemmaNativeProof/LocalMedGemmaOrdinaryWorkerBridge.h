#import <Foundation/Foundation.h>
#include <stdint.h>

NS_ASSUME_NONNULL_BEGIN
// Native worker only. The single current predicate is retained through return;
// this function exports neither a model handle nor a storage/tool callback.
// This is an address witness only. Swift must additionally verify the installed
// app's signed runtime receipt and committed selection before advertising tools.
FOUNDATION_EXPORT BOOL OrotHasVerifiedLocalMedGemmaToolFrames(void);
FOUNDATION_EXPORT NSString *_Nullable OrotRunVerifiedLocalMedGemmaTurn(NSString *input,
                                                                       BOOL isMessageEnvelope,
                                                                       BOOL (^isCurrent)(void));

// Native-only selected lease. No React module exports this class or its factory.
@interface OrotLocalMedGemmaTypedSelectionWitness : NSObject
@property(nonatomic, readonly) uint64_t generation;
- (instancetype)init NS_UNAVAILABLE;
- (void)retire;
@end

FOUNDATION_EXPORT OrotLocalMedGemmaTypedSelectionWitness
    *_Nullable OrotMakeLocalMedGemmaTypedSelectionWitness(BOOL (^isCurrent)(void),
                                                          void (^retire)(void));
NS_ASSUME_NONNULL_END

#ifdef __cplusplus
#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
#include "LocalMedGemmaTypedNativeContinuation.h"

namespace orot::litert {
// The selected lease and the trusted native ledger must agree before any file
// or engine access. Never call these functions from the React bridge.
std::pair<TypedNativeContinuation::BeginStatus, std::shared_ptr<TypedNativeContinuation>>
BeginSelectedLocalMedGemmaTypedTurn(OrotLocalMedGemmaTypedSelectionWitness *_Nullable,
                                    int max_output_tokens, const char *_Nullable compiled_caption,
                                    const char *_Nullable approved_schema,
                                    const char *_Nullable owned_prompt,
                                    LiteRtLmStreamCallback _Nullable callback,
                                    std::shared_ptr<void> cookie) noexcept;

// Close on the original dedicated worker, not an arbitrary GCD queue thread.
// The private Graph host calls this only on the same retained original worker.
TypedFinalReplay::Status
ResumeSelectedPublicLiteratureTurn(OrotLocalMedGemmaTypedSelectionWitness *_Nullable,
                                   const std::shared_ptr<TypedNativeContinuation> &,
                                   NativePublicLiteratureCompletion, StagedDecoder,
                                   std::shared_ptr<TypedFinalReplay> &) noexcept;

// Retain the slot on an unconfirmed drain; the owner may retry cleanup only.
TypedRetainedOffer::Retirement
CloseSelectedLocalMedGemmaTypedTurn(OrotLocalMedGemmaTypedSelectionWitness *_Nullable,
                                    std::shared_ptr<TypedNativeContinuation> &) noexcept;
} // namespace orot::litert
#endif
#endif
