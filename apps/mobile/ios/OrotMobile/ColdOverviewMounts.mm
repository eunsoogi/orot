#import "ColdOverviewMounts.h"

#import <React_RCTAppDelegate/RCTReactNativeFactory.h>
#import <React_RCTAppDelegate/RCTRootViewFactory.h>
#import <React/RCTSurfacePresenter.h>
#import <React/RCTSurfacePresenterStub.h>
#import <ReactCommon/RCTHost.h>

/// The presenter holds its observers weakly, so releasing this one ends the observation.
@interface OrotColdOverviewMountObserver : NSObject <RCTSurfacePresenterObserver>
@property(nonatomic, copy) dispatch_block_t mounted;
@end

@implementation OrotColdOverviewMountObserver
- (void)didMountComponentsWithRootTag:(__unused NSInteger)rootTag {
    self.mounted();
}
@end

NSObject *OrotObserveColdOverviewMounts(NSObject *factory, dispatch_block_t mounted) {
    if (![factory isKindOfClass:RCTReactNativeFactory.class])
        return nil;
    RCTSurfacePresenter *presenter =
        ((RCTReactNativeFactory *)factory).rootViewFactory.reactHost.surfacePresenter;
    if (!presenter)
        return nil;
    OrotColdOverviewMountObserver *observer = [OrotColdOverviewMountObserver new];
    observer.mounted = mounted;
    [presenter addObserver:observer];
    return observer;
}
