#if OROT_TESTS
#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

// Test products only: arming takes no input, and writer marks carry one fixed stage.
@interface RCT_EXTERN_MODULE (OrotRouteResponsiveness, RCTEventEmitter)
RCT_EXTERN_METHOD(arm)
RCT_EXTERN_METHOD(recordWriter : (nonnull NSNumber *)sequence stage : (NSString *)stage)
@end
#endif
