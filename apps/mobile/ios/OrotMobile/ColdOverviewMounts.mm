#import "ColdOverviewMounts.h"

#import <React/RCTMountingTransactionObserving.h>
#import <React/RCTViewComponentView.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/ComponentDescriptors.h>

using namespace facebook::react;

/// The app retains the token only while observing the initial window. A second window
/// must not wake the first window's recorder.
@interface OrotColdOverviewMountObserver : NSObject
@property(nonatomic, weak) UIWindow *window;
@property(nonatomic, copy) dispatch_block_t mounted;
@end

@implementation OrotColdOverviewMountObserver
@end

static __weak OrotColdOverviewMountObserver *activeObserver;

static void OrotColdOverviewMountChanged(UIWindow *window) {
    OrotColdOverviewMountObserver *observer = activeObserver;
    if (window && observer.window == window)
        observer.mounted();
}

NSObject *OrotObserveColdOverviewMounts(UIWindow *window, dispatch_block_t mounted) {
    OrotColdOverviewMountObserver *observer = [OrotColdOverviewMountObserver new];
    observer.window = window;
    observer.mounted = mounted;
    activeObserver = observer;
    return observer;
}

/// This app-owned Fabric component only marks a pending native update. The Swift
/// recorder samples later, after peer components have completed their mount callbacks.
@interface OrotColdOverviewMountMarker : RCTViewComponentView <RCTMountingTransactionObserving>
@end

@implementation OrotColdOverviewMountMarker {
    __weak UIWindow *_lastWindow;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
    return concreteComponentDescriptorProvider<OrotColdOverviewMountComponentDescriptor>();
}

- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)telemetry {
    OrotColdOverviewMountChanged(self.window);
}

- (void)didMoveToWindow {
    UIWindow *previous = _lastWindow;
    [super didMoveToWindow];
    _lastWindow = self.window;
    if (previous != self.window) {
        // A marker removed with the initial screen will not receive DidMount.
        OrotColdOverviewMountChanged(previous);
        OrotColdOverviewMountChanged(self.window);
    }
}

@end
