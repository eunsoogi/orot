#import <React/RCTScrollViewComponentView.h>
#import <react/renderer/components/scrollview/ScrollViewProps.h>
#import <react/featureflags/ReactNativeFeatureFlags.h>
#import <react/renderer/mounting/MountingTransaction.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/ComponentDescriptors.h>
#import "ScheduleAnchorGate.h"

using namespace facebook::react;

// Observes only a mounted Calendar row whose current props carry a pinch sample.
@interface OrotScheduleAnchorCommitMarker : RCTViewComponentView <RCTMountingTransactionObserving>
@end

@implementation OrotScheduleAnchorCommitMarker {
    orot::ScheduleAnchorGate _gate;
    std::optional<uint64_t> _mount;
    SurfaceId _surface;
    SurfaceId _mountSurface;
    BOOL _staged;
    __weak UIWindow *_mountWindow;
    BOOL _bound;
    __weak RCTScrollViewComponentView *_scrollOwner;
    __weak UIWindow *_windowOwner;
}

- (void)mountingTransactionWillMount:(const MountingTransaction &)transaction
                withSurfaceTelemetry:(const SurfaceTelemetry &)telemetry {
    if (!NSThread.isMainThread || !self.window)
        return;
    _mountWindow = self.window;
    _mount = transaction.getNumber();
    _mountSurface = transaction.getSurfaceId();
    _staged = NO;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
    return concreteComponentDescriptorProvider<OrotScheduleAnchorCommitComponentDescriptor>();
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps {
    [super updateProps:props oldProps:oldProps];
    const auto &sample = static_cast<const OrotScheduleAnchorCommitProps &>(*props);
    // A non-anchor row receives no packet. Do not resolve its ancestors or
    // measure UIKit geometry in every shared-surface transaction.
    UIWindow *window = _mountWindow;
    if (!NSThread.isMainThread || !_mount || !window || self.window != window ||
        sample.generation <= 0)
        return;
    auto scroll = [RCTScrollViewComponentView findScrollViewComponentViewForView:self];
    if (!scroll || scroll.window != window ||
        (_bound && (_scrollOwner != scroll || _windowOwner != window || _surface != _mountSurface)))
        return;
    _bound = YES;
    _surface = _mountSurface;
    _scrollOwner = scroll;
    _windowOwner = window;
    if (!_staged)
        _gate.willMount(*_mount);
    _staged = YES;
    _gate.stage(
        {static_cast<uint64_t>(sample.generation), sample.rowTop, sample.rowHeight, sample.targetY},
        *_mount);
}

- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)telemetry {
    if (!NSThread.isMainThread || !_mount || *_mount != transaction.getNumber() ||
        transaction.getSurfaceId() != _mountSurface)
        return;
    _mount.reset(); // Delegate callbacks cannot re-enter this application.
    if (!_staged)
        return;
    _staged = NO;
    auto scrollOwner = _scrollOwner;
    UIWindow *window = _windowOwner;
    auto scroll = scrollOwner.scrollView;
    const auto props = scrollOwner ? [scrollOwner props] : nullptr;
    const bool exclusive =
        props && !static_cast<const ScrollViewProps &>(*props).maintainVisibleContentPosition;
    const bool exact =
        scroll != nil && window.isKeyWindow && self.window == window && scroll.window == window &&
        [RCTScrollViewComponentView findScrollViewComponentViewForView:self] == scrollOwner &&
        [self isDescendantOfView:scrollOwner.containerView];
    const CGRect row = exact ? [self convertRect:self.bounds toView:scroll] : CGRectNull;
    const auto inset = scroll.adjustedContentInset;
    const auto low = -inset.top;
    const auto high =
        std::max(low, scroll.contentSize.height + inset.bottom - scroll.bounds.size.height);
    const auto current = scroll.contentOffset;
    auto y = _gate.didMount(
        transaction.getNumber(),
        {
            CGRectGetMinY(row),
            CGRectGetHeight(row),
            current.y,
            low,
            high,
            exact,
            exact && exclusive && !scroll.tracking && !scroll.dragging && !scroll.decelerating &&
                !scroll.zooming && scroll.zoomScale == 1 && scroll.bounds.size.height > 0,
            !ReactNativeFeatureFlags::enableImmediateUpdateModeForContentOffsetChanges(),
        });
    if (!y || !_eventEmitter)
        return;
    // The stock delegate publishes its normal onScroll to the VirtualizedList.
    // Do not force a scroll event, synthesize scroll-end, or override the delegate.
    if (std::abs(y->y - current.y) > 0.001) {
        [scroll setContentOffset:CGPointMake(current.x, y->y) animated:NO];
    }
    const auto actual = scroll.contentOffset.y;
    if (std::abs(actual - y->y) <= 0.5) {
        auto emitter =
            std::static_pointer_cast<const OrotScheduleAnchorCommitEventEmitter>(_eventEmitter);
        emitter->onCommittedAnchor({static_cast<int>(y->generation), actual});
    }
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    if (self.window != _windowOwner) {
        // Detach retires the outstanding sample, not its generation watermark.
        // A new window can enroll only through a fresh WillMount and newer props.
        _gate.retire();
        _mount.reset();
        _staged = NO;
        _bound = NO;
        _scrollOwner = nil;
        _windowOwner = nil;
    }
}

+ (BOOL)shouldBeRecycled {
    return NO;
}
@end
