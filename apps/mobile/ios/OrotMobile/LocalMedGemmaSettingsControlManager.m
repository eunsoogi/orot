// The standalone product setup requires the signed archive attestation too.
#if (defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION) ||       \
    (defined(OROT_LITERT_PRODUCT_SETUP) && OROT_LITERT_PRODUCT_SETUP) ||                           \
    (defined(OROT_LITERT_SIGNED_PRODUCT_SETUP) && OROT_LITERT_SIGNED_PRODUCT_SETUP &&              \
     defined(OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) &&                                         \
     OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
#import <React/RCTViewManager.h>

@interface RCT_EXTERN_MODULE (LocalMedGemmaSettingsControlManager, RCTViewManager)
@end
#endif
