#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

@interface DietPartyWheelView
    : UIView <UIPickerViewDataSource, UIPickerViewDelegate, UIPickerViewAccessibilityDelegate,
              UIGestureRecognizerDelegate>
@property(nonatomic, copy) NSArray<NSString *> *labels;
@property(nonatomic, copy) NSString *wheelLabel;
@property(nonatomic, assign) NSInteger initialIndex;
@property(nonatomic, assign) BOOL inlineDisplay;
@property(nonatomic, assign) BOOL confirmationRequested;
@property(nonatomic, copy) RCTDirectEventBlock onConfirmSelection;
@property(nonatomic, copy) RCTDirectEventBlock onChangeSelection;
@end

@implementation DietPartyWheelView {
    UIPickerView *_picker;
    UITapGestureRecognizer *_inlineTap;
}

- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.clipsToBounds = YES;
        _picker = [[UIPickerView alloc] initWithFrame:CGRectZero];
        _picker.dataSource = self;
        _picker.delegate = self;
        [self addSubview:_picker];
        _inlineTap = [[UITapGestureRecognizer alloc] initWithTarget:self
                                                            action:@selector(cycleInlineSelection:)];
        _inlineTap.delegate = self;
        _inlineTap.enabled = NO;
        [self addGestureRecognizer:_inlineTap];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(contentSizeChanged:)
                                                   name:UIContentSizeCategoryDidChangeNotification
                                                 object:nil];
    }
    return self;
}

- (void)layoutSubviews {
    [super layoutSubviews];
    // UIKit may impose its own picker height. Center its actual frame in the
    // measured React host and clip any selection background outside that host.
    _picker.frame = self.bounds;
    _picker.center = CGPointMake(CGRectGetMidX(self.bounds), CGRectGetMidY(self.bounds));
}

- (void)setLabels:(NSArray<NSString *> *)labels {
    if ([_labels isEqualToArray:labels]) {
        return;
    }
    _labels = [labels copy];
    [_picker reloadAllComponents];
    [self selectInitialRow];
}

- (void)setInlineDisplay:(BOOL)inlineDisplay {
    if (_inlineDisplay == inlineDisplay) {
        return;
    }
    _inlineDisplay = inlineDisplay;
    _inlineTap.enabled = inlineDisplay;
    [_picker reloadAllComponents];
    [self selectInitialRow];
}

// The clipped inline wheel shows only the current row. A tap anywhere in
// that suffix explicitly changes units; moving the finger still scrolls UIKit.
- (void)cycleInlineSelection:(UITapGestureRecognizer *)gesture {
    NSInteger count = (NSInteger)self.labels.count;
    if (gesture.state != UIGestureRecognizerStateRecognized || !self.inlineDisplay ||
        self.window == nil || self.onChangeSelection == nil || count < 2 || _initialIndex < 0 ||
        _initialIndex >= count) {
        return;
    }
    self.onChangeSelection(@{@"index" : @((_initialIndex + 1) % count)});
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer
    shouldBeRequiredToFailByGestureRecognizer:(UIGestureRecognizer *)otherGestureRecognizer {
    // Give this explicit tap precedence only over the picker's own tap. Its
    // pan recognizers stay independent, as does the full-size party wheel.
    return gestureRecognizer == _inlineTap &&
           [otherGestureRecognizer isKindOfClass:UITapGestureRecognizer.class] &&
           [otherGestureRecognizer.view isDescendantOfView:_picker];
}

- (UIFontTextStyle)wheelTextStyle {
    return self.inlineDisplay ? UIFontTextStyleSubheadline : UIFontTextStyleTitle2;
}

- (void)setInitialIndex:(NSInteger)initialIndex {
    _initialIndex = initialIndex;
    [self selectInitialRow];
}

- (void)selectInitialRow {
    if (_initialIndex >= 0 && _initialIndex < (NSInteger)self.labels.count) {
        [_picker selectRow:_initialIndex inComponent:0 animated:NO];
    }
}

- (void)setConfirmationRequested:(BOOL)confirmationRequested {
    if (_confirmationRequested == confirmationRequested) {
        return;
    }
    _confirmationRequested = confirmationRequested;
    if (!confirmationRequested || self.window == nil) {
        return;
    }
    // Read the UIKit wheel's actual selection at confirmation, not a JS scroll event.
    NSInteger row = [_picker selectedRowInComponent:0];
    if (row >= 0 && row < (NSInteger)self.labels.count && self.onConfirmSelection != nil) {
        self.onConfirmSelection(@{@"index" : @(row)});
    }
}

- (void)contentSizeChanged:(NSNotification *)notification {
    NSInteger row = [_picker selectedRowInComponent:0];
    [_picker reloadAllComponents];
    if (row >= 0 && row < (NSInteger)self.labels.count) {
        [_picker selectRow:row inComponent:0 animated:NO];
    }
}

- (NSInteger)numberOfComponentsInPickerView:(UIPickerView *)pickerView {
    return 1;
}

- (NSInteger)pickerView:(UIPickerView *)pickerView numberOfRowsInComponent:(NSInteger)component {
    return (NSInteger)self.labels.count;
}

- (CGFloat)pickerView:(UIPickerView *)pickerView rowHeightForComponent:(NSInteger)component {
    return MAX(self.inlineDisplay ? 44 : 36,
               [UIFont preferredFontForTextStyle:[self wheelTextStyle]].lineHeight + 8);
}

- (UIView *)pickerView:(UIPickerView *)pickerView
            viewForRow:(NSInteger)row
          forComponent:(NSInteger)component
           reusingView:(UIView *)view {
    UILabel *label = [view isKindOfClass:UILabel.class] ? (UILabel *)view : [[UILabel alloc] init];
    label.font = [UIFont preferredFontForTextStyle:[self wheelTextStyle]];
    label.adjustsFontForContentSizeCategory = YES;
    label.textAlignment = NSTextAlignmentCenter;
    // Inline units present the controlled suffix above this gesture surface.
    label.textColor = self.inlineDisplay ? UIColor.clearColor : UIColor.labelColor;
    label.text = self.labels[(NSUInteger)row];
    return label;
}

// Unit suffix callers opt into immediate changes; party callers still confirm.
- (void)pickerView:(UIPickerView *)pickerView
      didSelectRow:(NSInteger)row
       inComponent:(NSInteger)component {
    if (component == 0 && self.window != nil && row >= 0 && row < (NSInteger)self.labels.count &&
        self.onChangeSelection != nil) {
        self.onChangeSelection(@{@"index" : @(row)});
    }
}

- (NSString *)pickerView:(UIPickerView *)pickerView
    accessibilityLabelForComponent:(NSInteger)component {
    return self.wheelLabel;
}

@end

@interface DietPartyWheelManager : RCTViewManager
@end

@implementation DietPartyWheelManager

RCT_EXPORT_MODULE(DietPartyWheel)
RCT_EXPORT_VIEW_PROPERTY(labels, NSArray)
RCT_EXPORT_VIEW_PROPERTY(initialIndex, NSInteger)
RCT_EXPORT_VIEW_PROPERTY(inlineDisplay, BOOL)
RCT_EXPORT_VIEW_PROPERTY(wheelLabel, NSString)
RCT_EXPORT_VIEW_PROPERTY(confirmationRequested, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onConfirmSelection, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onChangeSelection, RCTDirectEventBlock)

- (UIView *)view {
    return [DietPartyWheelView new];
}

@end
