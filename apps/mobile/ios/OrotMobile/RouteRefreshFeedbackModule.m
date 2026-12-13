#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

// The JS presentation requests an impact only after a gesture is accepted.
@interface RouteRefreshFeedbackModule : NSObject <RCTBridgeModule>
@end

@implementation RouteRefreshFeedbackModule

RCT_EXPORT_MODULE(RouteRefreshFeedbackModule)

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

- (dispatch_queue_t)methodQueue {
    return dispatch_get_main_queue();
}

- (void)emitAcceptedImpact {
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
        return;
    }
    UIImpactFeedbackGenerator *generator =
        [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];
    [generator impactOccurred];
}

RCT_EXPORT_METHOD(didAcceptPull) {
    [self emitAcceptedImpact];
}

RCT_EXPORT_METHOD(didAcceptLongPress) {
    if (UIApplication.sharedApplication.isProtectedDataAvailable) {
        [self emitAcceptedImpact];
    }
}

@end
