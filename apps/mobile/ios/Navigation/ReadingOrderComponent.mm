#import <React/RCTViewComponentView.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/ComponentDescriptors.h>

using namespace facebook::react;

/// Gives VoiceOver its mounted children in React order instead of an order UIKit derives from
/// frames. A text editor above the screen reports no accessibility frame, so a derived order can
/// leave it last.
@interface OrotReadingOrderComponent : RCTViewComponentView
@end

@implementation OrotReadingOrderComponent

+ (ComponentDescriptorProvider)componentDescriptorProvider {
    return concreteComponentDescriptorProvider<OrotReadingOrderComponentDescriptor>();
}

/// Read the live children each time, so opening or closing an editor needs no separate update.
- (NSArray *)accessibilityElements {
    NSMutableArray<UIView *> *ordered = [NSMutableArray new];
    for (UIView *child in self.subviews) {
        if (!child.hidden && !child.accessibilityElementsHidden) {
            [ordered addObject:child];
        }
    }
    return ordered.count > 0 ? ordered : nil;
}

@end
