#import "MaterialSwipeActionArtwork.h"
#import "MaterialSwipeTableGeometry.h"
#import <stdio.h>
#import <stdlib.h>

// The host supplies only the measured rect. UIKit creates the contextual action,
// looks up the SF Symbol and renders the shipping artwork without a window.
@interface MeasuredSwipeTable : UITableView
@end
@implementation MeasuredSwipeTable
- (CGRect)rectForRowAtIndexPath:(NSIndexPath *)indexPath {
    return self.bounds;
}
@end

static void requireArtwork(BOOL condition, const char *reason) {
    if (!condition) {
        fprintf(stderr, "Material swipe artwork: %s\n", reason);
        exit(1);
    }
}

// A cancelled swipe must leave the next narrow or expanded layout grouped.
static void verifyClip(CGFloat width) {
    UITableViewCell *cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleDefault
                                                   reuseIdentifier:nil];
    cell.frame = CGRectMake(0, 0, width, 80);
    OrotClipMaterialSwipeFace(cell, 20);
    requireArtwork(cell.contentView.layer.cornerRadius == 20 && cell.contentView.clipsToBounds,
                   "the moving face was not clipped");
    OrotClipMaterialSwipeFace(cell, 0);
    requireArtwork(cell.contentView.layer.cornerRadius == 0 && !cell.contentView.clipsToBounds,
                   "closing did not restore the grouped face");
}

static UIContextualAction *paint(UITableView *table, NSString *label, BOOL deleting, BOOL paired,
                                 NSString *symbol, CGFloat diameter) {
    NSString *title = deleting ? @"삭제" : label;
    UIContextualActionStyle style =
        deleting ? UIContextualActionStyleDestructive : UIContextualActionStyleNormal;
    UIContextualAction *action = [UIContextualAction
        contextualActionWithStyle:style
                            title:title
                          handler:^(UIContextualAction *sender, UIView *view,
                                    void (^complete)(BOOL)) {
                            requireArtwork(NO, "painting must not invoke an action");
                          }];
    if (deleting)
        action.accessibilityLabel = label;
    else
        action.backgroundColor = UIColor.systemBlueColor;
    UIColor *original = action.backgroundColor;
    NSMutableDictionary *descriptor = [@{@"symbol" : symbol, @"label" : label} mutableCopy];
    if (paired)
        descriptor[@"iconOnly"] = @YES;
    OrotApplyMaterialSwipeArtwork(action, descriptor, table,
                                  [NSIndexPath indexPathForRow:0 inSection:0]);
    if (diameter == 0) {
        requireArtwork([action.title isEqual:title], "missing artwork lost its caption");
        requireArtwork([action.backgroundColor isEqual:original],
                       "fallback lost the stock background");
        return action;
    }
    requireArtwork(paired ? action.title == nil : [action.title isEqual:title],
                   "only a painted Share/Delete pair should omit captions");
    requireArtwork([action.accessibilityLabel isEqual:label], "spoken action name changed");
    requireArtwork([action.backgroundColor isEqual:UIColor.clearColor], "opaque backdrop");
    requireArtwork(CGSizeEqualToSize(action.image.size, CGSizeMake(diameter, diameter)),
                   "wrong disc size");
    return action;
}

int main(void) {
    @autoreleasepool {
        UIView *host = [UIView new];
        UITableView *table = [MeasuredSwipeTable new];
        [host addSubview:table];
        for (NSNumber *width in @[ @320, @834 ]) {
            verifyClip(width.doubleValue);
            for (NSNumber *height in @[ @44, @80 ]) {
                table.frame = CGRectMake(0, 0, width.doubleValue, height.doubleValue);
                CGFloat diameter = height.integerValue == 44 ? 36 : 48;
                for (NSNumber *deletion in @[ @NO, @YES ]) {
                    BOOL deleting = deletion.boolValue;
                    NSString *symbol = deleting ? @"trash" : @"square.and.arrow.up";
                    NSString *label = deleting ? @"삭제" : @"공유";
                    UIContextualAction *recording =
                        paint(table, label, deleting, YES, symbol, diameter);
                    UIContextualAction *memory =
                        paint(table, [@"기억 " stringByAppendingString:label], deleting, YES,
                              symbol, diameter);
                    requireArtwork([UIImagePNGRepresentation(recording.image)
                                       isEqual:UIImagePNGRepresentation(memory.image)],
                                   "the same action produced different pixels");
                }
                paint(table, @"기억 삭제", YES, NO, @"trash", height.integerValue == 44 ? 0 : 48);
            }
            // A valid symbol alone is insufficient when the row cannot fit a disc.
            table.frame = CGRectMake(0, 0, width.doubleValue, 35);
            paint(table, @"공유", NO, YES, @"square.and.arrow.up", 0);
            paint(table, @"기억 삭제", YES, YES, @"trash", 0);
            table.frame = CGRectMake(0, 0, width.doubleValue, 80);
            paint(table, @"기억 공유", NO, YES, @"unavailable.synthetic.symbol", 0);
        }
        puts("Material swipe artwork: matched images, names, fallback titles and clip restoration");
    }
    return 0;
}
