#import <React/RCTComponent.h>
#import <React/RCTView.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIGestureRecognizerSubclass.h>
#import <UIKit/UIKit.h>

// Keep system scroll and chart touches ordinary until a one-finger hold wins.
@interface OrotSingleTouchHold : UILongPressGestureRecognizer
@end

@implementation OrotSingleTouchHold
- (BOOL)cancelIfMultipleTouches:(UIEvent *)event {
    if (event.allTouches.count <= 1)
        return NO;
    if (self.state == UIGestureRecognizerStatePossible)
        self.state = UIGestureRecognizerStateFailed;
    else
        self.state = UIGestureRecognizerStateCancelled;
    return YES;
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    if (![self cancelIfMultipleTouches:event])
        [super touchesBegan:touches withEvent:event];
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    if (![self cancelIfMultipleTouches:event])
        [super touchesMoved:touches withEvent:event];
}
@end

@interface OverviewWidgetLongPressView : RCTView
@property(nonatomic, strong) OrotSingleTouchHold *hold;
@property(nonatomic, copy) RCTDirectEventBlock onWidgetLongPress;
@property(nonatomic) BOOL dragEnabled;
@property(nonatomic) BOOL active;
@property(nonatomic) NSUInteger sequence;
@property(nonatomic) CGPoint lastPoint;
@property(nonatomic) CGPoint anchor;
@end

@implementation OverviewWidgetLongPressView
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        _hold = [[OrotSingleTouchHold alloc] initWithTarget:self action:@selector(didHold:)];
        _hold.minimumPressDuration = 0.4;
        _hold.allowableMovement = 8;
        _hold.numberOfTouchesRequired = 1;
        _hold.cancelsTouchesInView = YES;
        _hold.delaysTouchesBegan = NO;
        _hold.enabled = NO;
        [self addGestureRecognizer:_hold];
    }
    return self;
}

- (void)emitPhase:(NSString *)phase {
    if (!self.onWidgetLongPress)
        return;
    NSDictionary *payload = @{
        @"phase" : phase,
        @"sequence" : @(self.sequence),
        @"x" : @(self.lastPoint.x),
        @"y" : @(self.lastPoint.y),
        @"localX" : @(self.anchor.x),
        @"localY" : @(self.anchor.y),
    };
    self.onWidgetLongPress(payload);
}

- (void)cancelHold {
    if (!self.active)
        return;
    self.active = NO;
    [self emitPhase:@"cancel"];
}

- (void)setDragEnabled:(BOOL)dragEnabled {
    _dragEnabled = dragEnabled;
    if (!dragEnabled)
        [self cancelHold];
    self.hold.enabled = dragEnabled;
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    if (!self.window)
        [self cancelHold];
}

- (void)didHold:(OrotSingleTouchHold *)gesture {
    if (!self.window || gesture.state == UIGestureRecognizerStateCancelled ||
        gesture.state == UIGestureRecognizerStateFailed) {
        [self cancelHold];
        return;
    }
    self.lastPoint = [gesture locationInView:self.window];
    switch (gesture.state) {
    case UIGestureRecognizerStateBegan:
        self.sequence += 1;
        self.anchor = [gesture locationInView:self];
        self.active = YES;
        [self emitPhase:@"begin"];
        break;
    case UIGestureRecognizerStateChanged:
        if (self.active)
            [self emitPhase:@"change"];
        break;
    case UIGestureRecognizerStateEnded:
        if (!self.active)
            return;
        self.active = NO;
        [self emitPhase:@"end"];
        break;
    default:
        break;
    }
}
@end

@interface OverviewWidgetLongPressViewManager : RCTViewManager
@end

@implementation OverviewWidgetLongPressViewManager
RCT_EXPORT_MODULE(OverviewWidgetLongPressView)
RCT_EXPORT_VIEW_PROPERTY(dragEnabled, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onWidgetLongPress, RCTDirectEventBlock)
+ (BOOL)requiresMainQueueSetup {
    return YES;
}
- (UIView *)view {
    return [OverviewWidgetLongPressView new];
}
@end
