#pragma once

#import <UIKit/UIKit.h>

// Supply only artwork; UIKit still owns the action's bounds, caption, and touch handling.
// A square image keeps each disc independent of the height of the owning row.
static UIImage *OrotMaterialActionArtwork(UIImage *symbol, UIColor *fill, CGFloat available) {
    if (!symbol || symbol.size.width <= 0 || symbol.size.height <= 0)
        return nil;
    const CGFloat diameter = MIN(48, available);
    if (diameter < 28)
        return nil;
    const CGFloat glyphSize = MIN(20, diameter / 2);
    CGRect circle = CGRectMake(0, 0, diameter, diameter);
    UIImage *glyph = [symbol imageWithTintColor:UIColor.whiteColor
                                  renderingMode:UIImageRenderingModeAlwaysOriginal];
    if (!glyph || glyph.size.width <= 0 || glyph.size.height <= 0)
        return nil;
    CGFloat factor = glyphSize / MAX(glyph.size.width, glyph.size.height);
    CGSize glyphBounds = CGSizeMake(glyph.size.width * factor, glyph.size.height * factor);
    CGRect glyphRect =
        CGRectMake((diameter - glyphBounds.width) / 2, (diameter - glyphBounds.height) / 2,
                   glyphBounds.width, glyphBounds.height);
    UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:circle.size];
    UIImage *artwork = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
      [fill setFill];
      [[UIBezierPath bezierPathWithOvalInRect:circle] fill];
      [glyph drawInRect:glyphRect];
    }];
    return [artwork imageWithRenderingMode:UIImageRenderingModeAlwaysOriginal];
}

/// A valid SF Symbol alone does not guarantee enough room for a disc. Preserve
/// UIKit's localized title and backdrop until the custom image is ready.
static void OrotApplyMaterialSwipeArtwork(UIContextualAction *action, NSDictionary *descriptor,
                                          UITableView *table, NSIndexPath *indexPath) {
    NSString *symbol = descriptor[@"symbol"];
    UIImage *icon = [UIImage systemImageNamed:symbol];
    action.image = icon;
    BOOL destructive = action.style == UIContextualActionStyleDestructive;
    BOOL iconOnly = [descriptor[@"iconOnly"] boolValue];
    if (!destructive && !iconOnly)
        return;
    CGFloat rowHeight = CGRectGetHeight([table rectForRowAtIndexPath:indexPath]);
    // Generated materials reserve enough host height for the 48 pt disc and stock caption.
    // All unmarked callers retain the same size-aware UIKit artwork as before the fixed-size pass.
    if ([descriptor[@"appearance"] isEqual:@"full-size-delete"] && rowHeight < 48 + 32)
        return;
    UIColor *color = destructive ? UIColor.systemRedColor : UIColor.systemBlueColor;
    UIColor *fill = [color resolvedColorWithTraitCollection:table.superview.traitCollection];
    UIImage *artwork = OrotMaterialActionArtwork(icon, fill, rowHeight - (iconOnly ? 8 : 32));
    if (artwork) {
        if (iconOnly) {
            action.title = nil;
            action.accessibilityLabel = descriptor[@"label"];
        }
        action.image = artwork;
        action.backgroundColor = UIColor.clearColor;
    }
}
