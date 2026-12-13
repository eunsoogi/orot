#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

@interface DietPartyWheelView
    : UIView <UIPickerViewDataSource, UIPickerViewDelegate, UIPickerViewAccessibilityDelegate>
@property(nonatomic, copy) NSArray<NSString *> *labels;
@property(nonatomic, copy) NSString *wheelLabel;
@property(nonatomic, assign) NSInteger initialIndex;
@property(nonatomic, assign) BOOL confirmationRequested;
@property(nonatomic, copy) RCTDirectEventBlock onConfirmSelection;
@end

@implementation DietPartyWheelView {
    UIPickerView *_picker;
}

- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        _picker = [[UIPickerView alloc] initWithFrame:self.bounds];
        _picker.autoresizingMask =
            UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        _picker.dataSource = self;
        _picker.delegate = self;
        [self addSubview:_picker];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(contentSizeChanged:)
                                                   name:UIContentSizeCategoryDidChangeNotification
                                                 object:nil];
    }
    return self;
}

- (void)setLabels:(NSArray<NSString *> *)labels {
    if ([_labels isEqualToArray:labels]) {
        return;
    }
    _labels = [labels copy];
    [_picker reloadAllComponents];
    [self selectInitialRow];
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
    return MAX(36, [UIFont preferredFontForTextStyle:UIFontTextStyleTitle2].lineHeight + 8);
}

- (UIView *)pickerView:(UIPickerView *)pickerView
            viewForRow:(NSInteger)row
          forComponent:(NSInteger)component
           reusingView:(UIView *)view {
    UILabel *label = [view isKindOfClass:UILabel.class] ? (UILabel *)view : [[UILabel alloc] init];
    label.font = [UIFont preferredFontForTextStyle:UIFontTextStyleTitle2];
    label.adjustsFontForContentSizeCategory = YES;
    label.textAlignment = NSTextAlignmentCenter;
    label.textColor = UIColor.labelColor;
    label.text = self.labels[(NSUInteger)row];
    return label;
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
RCT_EXPORT_VIEW_PROPERTY(wheelLabel, NSString)
RCT_EXPORT_VIEW_PROPERTY(confirmationRequested, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onConfirmSelection, RCTDirectEventBlock)

- (UIView *)view {
    return [DietPartyWheelView new];
}

@end
