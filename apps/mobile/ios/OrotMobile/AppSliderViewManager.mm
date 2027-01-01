#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

#include "AppSliderRange.h"
#import "RecordingSeekRecognizer.h"

@interface AppSliderView : UIView <UIGestureRecognizerDelegate>
@property(nonatomic, assign) double minimum;
@property(nonatomic, assign) double maximum;
@property(nonatomic, assign) double step;
@property(nonatomic, assign) BOOL releaseOnly;
@property(nonatomic, assign) double value;
@property(nonatomic, strong) UIColor *minimumTrackTintColor;
@property(nonatomic, copy) RCTDirectEventBlock onSeekComplete;
@property(nonatomic, copy) RCTDirectEventBlock onRangeChange;
- (BOOL)begin:(CGPoint)point;
- (Direction)move:(CGPoint)point;
- (void)finish:(CGPoint)point;
- (void)cancelContact;
@end

@implementation AppSliderView {
    UISlider *_thumb;
    RecordingSeekRecognizer *_gesture;
    RecordingSeekContact _contact;
}

- (instancetype)initWithFrame:(CGRect)frame {
    if (!(self = [super initWithFrame:frame]))
        return nil;
    _thumb = [[UISlider alloc] initWithFrame:self.bounds];
    // The React adjustable wrapper is the single accessibility owner.
    _thumb.userInteractionEnabled = YES;
    [_thumb addTarget:self
                  action:@selector(rangeChanged:)
        forControlEvents:UIControlEventValueChanged];
    _thumb.isAccessibilityElement = NO;
    _thumb.accessibilityElementsHidden = YES;
    [self addSubview:_thumb];

    _gesture = [[RecordingSeekRecognizer alloc] initWithTarget:nil action:nil];
    _gesture.delegate = self;
    _gesture.enabled = NO;
    __weak AppSliderView *weakSelf = self;
    _gesture.started = ^BOOL(CGPoint point) {
      return [weakSelf begin:point];
    };
    _gesture.moved = ^Direction(CGPoint point) {
      return [weakSelf move:point];
    };
    _gesture.finished = ^(CGPoint point) {
      [weakSelf finish:point];
    };
    _gesture.cancelled = ^{
      [weakSelf cancelContact];
    };
    [self addGestureRecognizer:_gesture];
    return self;
}

- (void)layoutSubviews {
    [super layoutSubviews];
    _thumb.frame = self.bounds;
}

- (void)setReleaseOnly:(BOOL)releaseOnly {
    if (_releaseOnly == releaseOnly)
        return;
    [_gesture retire];
    _releaseOnly = releaseOnly;
    _thumb.userInteractionEnabled = !releaseOnly;
    _gesture.enabled = releaseOnly;
    [self restoreClock];
}

- (void)setMinimum:(double)minimum {
    if (_minimum == minimum)
        return;
    _minimum = minimum;
    if (_contact.active())
        _contact.rangeChanged();
    else
        [self restoreClock];
}

- (void)setStep:(double)step {
    if (_step == step)
        return;
    _step = step;
    if (_contact.active())
        _contact.rangeChanged();
    else
        [self restoreClock];
}

- (void)setMaximum:(double)maximum {
    if (_maximum == maximum)
        return;
    _maximum = maximum;
    if (_contact.active())
        _contact.rangeChanged();
    else
        [self restoreClock];
}

- (void)setValue:(double)value {
    _value = value;
    if (!_contact.active() && !_thumb.tracking)
        [self restoreClock];
}

- (void)setMinimumTrackTintColor:(UIColor *)color {
    _minimumTrackTintColor = color;
    _thumb.minimumTrackTintColor = color;
}

- (void)cancelContact {
    if (_contact.active())
        [self restoreClock];
}

- (void)restoreClock {
    _contact.cancel();
    const AppSliderRange range(_minimum, _maximum, _step);
    _thumb.minimumValue = static_cast<float>(range.minimum);
    _thumb.maximumValue = static_cast<float>(range.maximum);
    [_thumb setValue:static_cast<float>(range.quantize(_value)) animated:NO];
}

- (void)rangeChanged:(UISlider *)sender {
    if (_releaseOnly || !self.window || !self.onRangeChange)
        return;
    const AppSliderRange range(_minimum, _maximum, _step);
    if (!range.usable())
        return;
    const double next = range.quantize(sender.value);
    [sender setValue:static_cast<float>(next) animated:NO];
    self.onRangeChange(@{@"position" : @(next)});
}

- (CGRect)thumbRect:(float)value {
    const CGRect track = [_thumb trackRectForBounds:_thumb.bounds];
    return [_thumb thumbRectForBounds:_thumb.bounds trackRect:track value:value];
}

- (BOOL)begin:(CGPoint)point {
    if (!_releaseOnly || !self.window || !self.onSeekComplete || !std::isfinite(_maximum) ||
        _maximum <= 0)
        return NO;
    CGPoint local = [self convertPoint:point toView:_thumb];
    CGRect rect = [self thumbRect:_thumb.value];
    const BOOL onThumb = CGRectContainsPoint(CGRectInset(rect, -8, -8), local);
    return _contact.start(local.x, local.y, onThumb, CGRectGetMidX(rect));
}

- (std::optional<double>)target:(CGPoint)point {
    const CGPoint local = [self convertPoint:point toView:_thumb];
    return _contact.preview(local.x, CGRectGetMidX([self thumbRect:0]),
                            CGRectGetMidX([self thumbRect:_thumb.maximumValue]),
                            _thumb.maximumValue);
}

- (Direction)move:(CGPoint)point {
    const CGPoint local = [self convertPoint:point toView:_thumb];
    const auto direction = _contact.classify(local.x, local.y);
    if (direction == Direction::scrub) {
        if (auto next = [self target:point])
            [_thumb setValue:static_cast<float>(*next) animated:NO];
    }
    return direction;
}

- (void)finish:(CGPoint)point {
    auto next = [self target:point];
    _contact.cancel();
    if (next && self.window && self.onSeekComplete) {
        [_thumb setValue:static_cast<float>(*next) animated:NO];
        self.onSeekComplete(@{@"position" : @(*next)});
    } else {
        [self restoreClock];
    }
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    if (!self.window)
        [_gesture retire];
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)recognizer
    shouldBeRequiredToFailByGestureRecognizer:(UIGestureRecognizer *)other {
    if (recognizer != _gesture)
        return NO;
    // A scroll waits only for this contact's direction, never for playback.
    for (UIView *ancestor = self.superview; ancestor; ancestor = ancestor.superview) {
        if ([ancestor isKindOfClass:UIScrollView.class] &&
            ((UIScrollView *)ancestor).panGestureRecognizer == other)
            return YES;
    }
    return NO;
}

@end

@interface AppSliderViewManager : RCTViewManager
@end

@implementation AppSliderViewManager

RCT_EXPORT_MODULE(AppSliderView)
RCT_EXPORT_VIEW_PROPERTY(minimum, double)
RCT_EXPORT_VIEW_PROPERTY(maximum, double)
RCT_EXPORT_VIEW_PROPERTY(step, double)
RCT_EXPORT_VIEW_PROPERTY(releaseOnly, BOOL)
RCT_EXPORT_VIEW_PROPERTY(value, double)
RCT_EXPORT_VIEW_PROPERTY(minimumTrackTintColor, UIColor)
RCT_EXPORT_VIEW_PROPERTY(onSeekComplete, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onRangeChange, RCTDirectEventBlock)

- (UIView *)view {
    return [AppSliderView new];
}

@end
