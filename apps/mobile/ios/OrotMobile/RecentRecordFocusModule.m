#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

@interface RecentRecordFocusModule : NSObject <RCTBridgeModule>
@end

@implementation RecentRecordFocusModule

RCT_EXPORT_MODULE(RecentRecordFocusModule)
@synthesize viewRegistry_DEPRECATED = _viewRegistry_DEPRECATED;

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

- (dispatch_queue_t)methodQueue {
    return dispatch_get_main_queue();
}

// No labels, identifiers, or window enumeration. Resolve only the current
// feed and prior visible rows supplied by that feed, and return an ordinal.
RCT_EXPORT_METHOD(focusedRow : (nonnull NSNumber *)scopeTag rowTags : (NSArray<NSNumber *> *)
                      rowTags resolve : (RCTPromiseResolveBlock)
                          resolve reject : (RCTPromiseRejectBlock)reject) {
    if (!UIAccessibilityIsVoiceOverRunning() || rowTags.count == 0 || rowTags.count > 5 ||
        UIApplication.sharedApplication.applicationState != UIApplicationStateActive ||
        !UIApplication.sharedApplication.isProtectedDataAvailable) {
        resolve(NSNull.null);
        return;
    }

    UIView *scope = [self.viewRegistry_DEPRECATED viewForReactTag:scopeTag];
    UIWindow *window = scope.window;
    if (!window.isKeyWindow || !window.windowScene ||
        window.windowScene.activationState != UISceneActivationStateForegroundActive) {
        resolve(NSNull.null);
        return;
    }

    id focused = UIAccessibilityFocusedElement(UIAccessibilityNotificationVoiceOverIdentifier);
    for (NSUInteger depth = 0; depth < 8 && [focused isKindOfClass:UIAccessibilityElement.class];
         depth++) {
        focused = ((UIAccessibilityElement *)focused).accessibilityContainer;
    }
    if (![focused isKindOfClass:UIView.class]) {
        resolve(NSNull.null);
        return;
    }

    UIView *focusedView = focused;
    if (focusedView.window != window || ![focusedView isDescendantOfView:scope]) {
        resolve(NSNull.null);
        return;
    }

    NSNumber *match = nil;
    for (NSUInteger index = 0; index < rowTags.count; index++) {
        UIView *row = [self.viewRegistry_DEPRECATED viewForReactTag:rowTags[index]];
        if (!row || row == scope || row.window != window || ![row isDescendantOfView:scope])
            continue;
        if (focusedView == row || [focusedView isDescendantOfView:row]) {
            if (match) {
                resolve(NSNull.null);
                return;
            }
            match = @(index);
        }
    }
    resolve(match ? (id)match : NSNull.null);
}

@end
