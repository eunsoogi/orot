#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>
#import <React/UIView+React.h>
#import <UIKit/UIKit.h>
#include <math.h>

@interface AppDateTimePickerView : UIView
@property(nonatomic, copy) NSString *mode;
@property(nonatomic, copy) NSString *display;
@property(nonatomic, copy) NSString *locale;
@property(nonatomic, copy) NSString *timeZoneName;
@property(nonatomic, strong) NSNumber *timestamp;
@property(nonatomic, strong) NSNumber *minimumTimestamp;
@property(nonatomic, strong) NSNumber *maximumTimestamp;
@property(nonatomic, copy) RCTDirectEventBlock onDateChange;
@property(nonatomic, copy) RCTDirectEventBlock onPickerDismiss;
@property(nonatomic, copy) RCTDirectEventBlock onMeasuredSize;
@end

@implementation AppDateTimePickerView {
    UIDatePicker *_picker;
    CGSize _reportedSize;
}

- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.clipsToBounds = YES;
        self.isAccessibilityElement = NO;
        _picker = [[UIDatePicker alloc] initWithFrame:CGRectZero];
        [_picker addTarget:self
                      action:@selector(dateChanged:)
            forControlEvents:UIControlEventValueChanged];
        [_picker addTarget:self
                      action:@selector(pickerDismissed:)
            forControlEvents:UIControlEventEditingDidEnd];
        [self addSubview:_picker];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(contentSizeChanged:)
                                                   name:UIContentSizeCategoryDidChangeNotification
                                                 object:nil];
    }
    return self;
}

- (UIView *)reactAccessibilityElement {
    return _picker;
}

- (NSDate *)dateForTimestamp:(NSNumber *)timestamp {
    if (timestamp == nil || !isfinite(timestamp.doubleValue)) {
        return nil;
    }
    return [NSDate dateWithTimeIntervalSince1970:timestamp.doubleValue / 1000.0];
}

- (void)didSetProps:(NSArray<NSString *> *)changedProps {
    [super didSetProps:changedProps];
    // The bridge can deliver related props in any order. Reconcile the complete
    // pair of bounds before applying the controlled date.
    _picker.datePickerMode = [self.mode isEqualToString:@"datetime"] ? UIDatePickerModeDateAndTime
                                                                     : UIDatePickerModeTime;
    _picker.preferredDatePickerStyle = [self.display isEqualToString:@"inline"]
                                           ? UIDatePickerStyleInline
                                           : UIDatePickerStyleWheels;
    _picker.locale = self.locale == nil ? nil : [NSLocale localeWithLocaleIdentifier:self.locale];
    _picker.timeZone =
        self.timeZoneName == nil ? nil : [NSTimeZone timeZoneWithName:self.timeZoneName];
    NSDate *minimum = [self dateForTimestamp:self.minimumTimestamp];
    NSDate *maximum = [self dateForTimestamp:self.maximumTimestamp];
    BOOL sameMinimum = _picker.minimumDate == minimum || [_picker.minimumDate isEqual:minimum];
    BOOL sameMaximum = _picker.maximumDate == maximum || [_picker.maximumDate isEqual:maximum];
    if (!sameMinimum || !sameMaximum) {
        _picker.minimumDate = nil;
        _picker.maximumDate = nil;
        _picker.minimumDate = minimum;
        _picker.maximumDate = maximum;
    }
    NSDate *date = [self dateForTimestamp:self.timestamp];
    if (date != nil && ![_picker.date isEqual:date]) {
        [_picker setDate:date animated:NO];
    }
    [self setNeedsLayout];
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    _reportedSize = CGSizeZero;
    [self setNeedsLayout];
}

- (void)contentSizeChanged:(NSNotification *)notification {
    [self setNeedsLayout];
}

- (void)layoutSubviews {
    [super layoutSubviews];
    CGFloat width = CGRectGetWidth(self.bounds);
    CGSize constraint = CGSizeMake(width > 0 ? width : UILayoutFittingCompressedSize.width,
                                   UILayoutFittingCompressedSize.height);
    CGSize size = [_picker sizeThatFits:constraint];
    if (!isfinite(size.width) || !isfinite(size.height) || size.width <= 0 || size.height <= 0) {
        return;
    }
    if (width > 0) {
        size.width = MIN(width, size.width);
    }
    _picker.frame = CGRectMake((width - size.width) / 2, 0, size.width, size.height);
    if (self.window != nil && self.onMeasuredSize != nil &&
        !CGSizeEqualToSize(_reportedSize, size)) {
        _reportedSize = size;
        self.onMeasuredSize(@{@"width" : @(size.width), @"height" : @(size.height)});
    }
}

- (void)dateChanged:(UIDatePicker *)sender {
    if (self.window == nil || self.onDateChange == nil) {
        return;
    }
    NSDate *date = sender.date;
    NSTimeZone *zone = sender.timeZone ?: NSTimeZone.localTimeZone;
    self.onDateChange(@{
        @"timestamp" : @(date.timeIntervalSince1970 * 1000),
        @"utcOffset" : @([zone secondsFromGMTForDate:date] / 60)
    });
    [self setNeedsLayout];
}

- (void)pickerDismissed:(UIDatePicker *)sender {
    if (self.window != nil && self.onPickerDismiss != nil) {
        self.onPickerDismiss(@{});
    }
}

@end

@interface AppDateTimePickerManager : RCTViewManager
@end

@implementation AppDateTimePickerManager
RCT_EXPORT_MODULE(AppDateTimePicker)
RCT_EXPORT_VIEW_PROPERTY(mode, NSString)
RCT_EXPORT_VIEW_PROPERTY(display, NSString)
RCT_EXPORT_VIEW_PROPERTY(locale, NSString)
RCT_EXPORT_VIEW_PROPERTY(timeZoneName, NSString)
RCT_EXPORT_VIEW_PROPERTY(timestamp, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(minimumTimestamp, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(maximumTimestamp, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(onDateChange, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onPickerDismiss, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onMeasuredSize, RCTDirectEventBlock)

- (UIView *)view {
    return [AppDateTimePickerView new];
}
@end
