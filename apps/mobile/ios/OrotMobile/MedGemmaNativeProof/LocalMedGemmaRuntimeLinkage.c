#include "LocalMedGemmaRuntimeLinkage.h"
#include <stddef.h>

#define OROT_V2_ABI(symbol) #symbol
static const char *const requiredV2[] = {
    OROT_V2_ABI(litert_lm_conversation_cancel_process),
    OROT_V2_ABI(litert_lm_conversation_config_create),
    OROT_V2_ABI(litert_lm_conversation_config_delete),
    OROT_V2_ABI(litert_lm_conversation_config_set_session_config),
    OROT_V2_ABI(litert_lm_conversation_delete),
    OROT_V2_ABI(litert_lm_conversation_wait_until_done),
    OROT_V2_ABI(litert_lm_engine_create),
    OROT_V2_ABI(litert_lm_engine_delete),
    OROT_V2_ABI(litert_lm_engine_settings_create_from_raw_file_descriptor),
    OROT_V2_ABI(litert_lm_engine_settings_delete),
    OROT_V2_ABI(litert_lm_engine_settings_set_single_threaded_execution),
    OROT_V2_ABI(litert_lm_orot_conversation_create_strict),
    OROT_V2_ABI(litert_lm_orot_conversation_send_verified_stop_stream_v2),
    OROT_V2_ABI(litert_lm_session_config_create),
    OROT_V2_ABI(litert_lm_session_config_delete),
    OROT_V2_ABI(litert_lm_session_config_set_max_output_tokens),
    OROT_V2_ABI(litert_lm_stream_chunk_get_error),
    OROT_V2_ABI(litert_lm_stream_chunk_get_text),
    OROT_V2_ABI(litert_lm_stream_chunk_is_final),
};
_Static_assert(sizeof requiredV2 / sizeof requiredV2[0] == 19, "Review ABI changes");

// The typed receiver is indivisible; the old verified-stop text ABI cannot stand in for it.
static const char *const requiredToolReceiverV2[] = {
    OROT_V2_ABI(litert_lm_orot_tool_receiver_create_v2),
    OROT_V2_ABI(litert_lm_orot_tool_receiver_start_v2),
    OROT_V2_ABI(litert_lm_orot_tool_receiver_cancel_v2),
    OROT_V2_ABI(litert_lm_orot_tool_receiver_wait_drain_v2),
    OROT_V2_ABI(litert_lm_orot_tool_receiver_replay_v2),
    OROT_V2_ABI(litert_lm_orot_tool_receiver_delete_quiescent_v2),
};
_Static_assert(sizeof requiredToolReceiverV2 / sizeof requiredToolReceiverV2[0] == 6,
               "Review the typed receiver ABI as one family");

bool OrotLiteRTSupportsVerifiedV2ABI(OrotLiteRTLinkSymbol lookup, void *context) {
    if (!lookup)
        return false;
    for (size_t index = 0; index < sizeof requiredV2 / sizeof requiredV2[0]; index++) {
        if (!lookup(context, requiredV2[index]))
            return false;
    }
    return true;
}

bool OrotLiteRTSupportsTypedToolReceiverV2ABI(OrotLiteRTLinkSymbol lookup, void *context) {
    if (!OrotLiteRTSupportsVerifiedV2ABI(lookup, context))
        return false;
    for (size_t index = 0; index < sizeof requiredToolReceiverV2 / sizeof requiredToolReceiverV2[0];
         index++) {
        if (!lookup(context, requiredToolReceiverV2[index]))
            return false;
    }
    return true;
}

// The standalone LLGuidance witness is for unsigned link proof only.
#if defined(OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF) &&                                               \
    (defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || defined(OROT_LITERT_PRODUCT_SETUP) ||            \
     defined(OROT_LITERT_ORDINARY_TURN_OWNER) ||                                                   \
     defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION))
#error "Standalone runtime linkage proof cannot be combined with a product or paired mode"
#endif

// The signed path must not borrow the legacy paired setup or owner flags.
#if defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) &&                                          \
    (defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || defined(OROT_LITERT_PRODUCT_SETUP) ||            \
     defined(OROT_LITERT_ORDINARY_TURN_OWNER))
#error "Signed standalone attestation cannot enable setup or select an ordinary owner"
#endif

#undef OROT_LITERT_TYPED_WITNESS
#undef OROT_LITERT_TYPED_DEVICE_WITNESS
#if defined(OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER)
#if OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
#if !defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
#error "Typed receiver bindings require the separately reviewed signed runtime profile"
#elif !OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
#error "Typed receiver bindings require the separately reviewed signed runtime profile"
#endif
#define OROT_LITERT_TYPED_WITNESS 1
#endif
#endif

#if defined(__APPLE__) &&                                                                          \
    (defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || defined(OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF) || \
     defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION))
#include <TargetConditionals.h>
#if TARGET_OS_IOS && !TARGET_OS_MACCATALYST
#if OROT_LITERT_SIGNED_V2_ORDINARY_WORKER && (TARGET_OS_SIMULATOR || !defined(__arm64__))
#error "Signed ordinary owner is available only in the arm64 iPhoneOS release profile"
#endif
#include "LocalMedGemmaStandaloneLoadedImage.h"

#if defined(OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER) &&                                         \
    OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
#include "LocalMedGemmaTypedReceiverLinkage.h"
#endif

#endif
#endif

bool OrotLiteRTHasLinkedEmbeddedVerifiedV2(const char *frameworksDirectory) {
#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) && defined(TARGET_OS_IOS) && TARGET_OS_IOS &&        \
    !TARGET_OS_MACCATALYST
    if (!frameworksDirectory || !*frameworksDirectory)
        return false;
    char directory[PATH_MAX];
    if (!realpath(frameworksDirectory, directory))
        return false;
    char auxiliaryPath[PATH_MAX], runtimePath[PATH_MAX];
    void *auxiliary = AlreadyLinked(
        directory, "GemmaModelConstraintProvider.framework/GemmaModelConstraintProvider",
        auxiliaryPath);
    if (!auxiliary)
        return false;
    void *runtime = AlreadyLinked(directory, "OrotLiteRTLM.framework/OrotLiteRTLM", runtimePath);
    LoadedImage image = {runtime, runtimePath};
    const bool result = runtime && OrotLiteRTSupportsVerifiedV2ABI(OwnSymbol, &image);
    if (runtime)
        dlclose(runtime);
    dlclose(auxiliary);
    return result;
#else
    (void)frameworksDirectory;
    return false;
#endif
}

#if ((defined(OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF) && OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF) ||    \
     (defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) &&                                        \
      OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION && !TARGET_OS_SIMULATOR)) &&                       \
    defined(TARGET_OS_IOS) && TARGET_OS_IOS && !TARGET_OS_MACCATALYST && defined(__arm64__)
#if defined(OROT_LITERT_TYPED_WITNESS) && !TARGET_OS_SIMULATOR
#define OROT_LITERT_TYPED_DEVICE_WITNESS 1
#endif
static bool EmbeddedStandaloneABI(bool toolReceiver, bool typedBindings) {
    char runtimePath[PATH_MAX];
    void *runtime = OpenStandaloneLoadedImage(runtimePath);
    if (!runtime)
        return false;
    LoadedImage image = {runtime, runtimePath};
    bool result = toolReceiver ? OrotLiteRTSupportsTypedToolReceiverV2ABI(OwnSymbol, &image)
                               : OrotLiteRTSupportsVerifiedV2ABI(OwnSymbol, &image);
    if (typedBindings) {
#if defined(OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER) &&                                         \
    OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
        result = result && VerifyTypedReceiverBindings(&image);
#else
        result = false;
#endif
    }
    dlclose(runtime);
    return result;
}
#endif

bool OrotLiteRTHasLinkedEmbeddedLLGuidanceV2Proof(void) {
#if defined(OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF) && OROT_LITERT_LLGUIDANCE_V2_LINK_PROOF &&       \
    defined(TARGET_OS_IOS) && TARGET_OS_IOS && !TARGET_OS_MACCATALYST && defined(__arm64__)
    return EmbeddedStandaloneABI(false, false);
#else
    return false;
#endif
}

bool OrotLiteRTHasLinkedEmbeddedSignedLLGuidanceABI(void) {
#if defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) &&                                          \
    OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION && defined(TARGET_OS_IOS) && TARGET_OS_IOS &&        \
    !TARGET_OS_MACCATALYST && !TARGET_OS_SIMULATOR && defined(__arm64__)
    return EmbeddedStandaloneABI(false, false);
#else
    return false;
#endif
}

bool OrotLiteRTHasLinkedEmbeddedSignedLLGuidanceToolReceiverV2ABI(void) {
#if defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) &&                                          \
    OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION && defined(TARGET_OS_IOS) && TARGET_OS_IOS &&        \
    !TARGET_OS_MACCATALYST && !TARGET_OS_SIMULATOR && defined(__arm64__)
    return EmbeddedStandaloneABI(true, false);
#else
    return false;
#endif
}

bool OrotLiteRTHasSignedLLGuidanceTypedReceiverBindings(void) {
#if defined(OROT_LITERT_TYPED_DEVICE_WITNESS)
    return EmbeddedStandaloneABI(true, true);
#else
    return false;
#endif
}
