#ifndef OROT_LOCAL_RUNTIME_LINKAGE_H
#define OROT_LOCAL_RUNTIME_LINKAGE_H
#include <stdbool.h>

// Reuse the original V2 worker only after the separate signed setup and owner opt-ins.
#if defined(OROT_LITERT_SIGNED_ORDINARY_OWNER) && OROT_LITERT_SIGNED_ORDINARY_OWNER
#if !(defined(OROT_LITERT_SIGNED_PRODUCT_SETUP) && OROT_LITERT_SIGNED_PRODUCT_SETUP &&             \
      defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) &&                                        \
      OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) ||                                                \
    defined(OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF) || defined(OROT_LITERT_PAIRED_CPU_V2_LINKED)
#error "Signed ordinary owner requires separate signed setup and attestation"
#endif
#define OROT_LITERT_SIGNED_V2_ORDINARY_WORKER 1
#else
#define OROT_LITERT_SIGNED_V2_ORDINARY_WORKER 0
#endif

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
#if !defined(OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER) ||                                        \
    !OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
#error "Typed product admission requires the reviewed typed receiver header"
#endif
#if !defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) ||                                         \
    !OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
#error "Typed product admission requires signed runtime attestation"
#endif
#endif

// Closed original CPU V2 adapter ABI; not a model or runtime health test.
#if defined(OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER) &&                                         \
    OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
#if (defined(OROT_LITERT_SIGNED_PRODUCT_SETUP) && OROT_LITERT_SIGNED_PRODUCT_SETUP) ||             \
    (defined(OROT_LITERT_SIGNED_ORDINARY_OWNER) && OROT_LITERT_SIGNED_ORDINARY_OWNER) ||           \
    (defined(OROT_LITERT_PRODUCT_SETUP) && OROT_LITERT_PRODUCT_SETUP) ||                           \
    (defined(OROT_LITERT_ORDINARY_TURN_OWNER) && OROT_LITERT_ORDINARY_TURN_OWNER)
#error "Typed runtime package witness cannot enable a product or ordinary owner"
#endif
#endif

typedef bool (*OrotLiteRTLinkSymbol)(void *context, const char *name);
bool OrotLiteRTSupportsVerifiedV2ABI(OrotLiteRTLinkSymbol, void *context);
// Exact typed receiver family, never a data/tool execution grant.
bool OrotLiteRTSupportsTypedToolReceiverV2ABI(OrotLiteRTLinkSymbol, void *context);

// No load, initialization, credential, protected data, or model access.
// Checks only already-linked trusted app framework images when build-enabled.
bool OrotLiteRTHasLinkedEmbeddedVerifiedV2(const char *frameworksDirectory);

// Read-only standalone LLGuidance proof; never a setup or provider availability signal.
bool OrotLiteRTHasLinkedEmbeddedLLGuidanceV2Proof(void);
// Address ownership only. The app must additionally check its signed packaging receipt.
bool OrotLiteRTHasLinkedEmbeddedSignedLLGuidanceABI(void);
bool OrotLiteRTHasLinkedEmbeddedSignedLLGuidanceToolReceiverV2ABI(void);
// True only when the private, reviewed typed vendor header was also compiled in.
bool OrotLiteRTHasSignedLLGuidanceTypedReceiverBindings(void);
#endif
