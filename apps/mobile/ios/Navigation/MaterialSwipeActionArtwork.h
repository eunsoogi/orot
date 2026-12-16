#pragma once

#import <UIKit/UIKit.h>

// VoiceOver still receives the full label when only icons are painted.
static NSString *OrotMaterialActionTitle(NSDictionary *descriptor) {
    if ([descriptor[@"iconOnly"] boolValue])
        return nil;
    return [descriptor[@"tone"] isEqual:@"destructive"] ? descriptor[@"caption"]
                                                        : descriptor[@"label"];
}

// UIKit owns action bounds, spacing and gestures. Both icons use the same square
// canvas, including when the caller requests no visible caption.
static UIImage *OrotMaterialActionArtwork(UIImage *symbol, UITraitCollection *traits,
                                          CGFloat rowHeight, UIColor *color) {
    if (!symbol || symbol.size.width <= 0 || symbol.size.height <= 0)
        return nil;
    // Leave space for UIKit's caption and insets on compact material rows.
    const CGFloat diameter = MIN(48, rowHeight - 32);
    if (diameter < 28)
        return nil;
    const CGFloat glyphSize = MIN(20, diameter / 2);
    CGRect circle = CGRectMake(0, 0, diameter, diameter);
    UIColor *fill = [color resolvedColorWithTraitCollection:traits];
    UIImage *glyph = [symbol imageWithTintColor:UIColor.whiteColor
                                  renderingMode:UIImageRenderingModeAlwaysOriginal];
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

/// Only the painted icon and backdrop change; the original UIKit action stays interactive.
static void OrotApplyMaterialSwipeArtwork(UIContextualAction *action, NSDictionary *descriptor,
                                          UITableView *table, NSIndexPath *indexPath) {
    NSString *symbol = descriptor[@"symbol"];
    UIImage *icon = [UIImage systemImageNamed:symbol];
    action.image = icon;
    BOOL destructive = action.style == UIContextualActionStyleDestructive;
    if (!destructive && ![descriptor[@"iconOnly"] boolValue])
        return;
    CGFloat rowHeight = CGRectGetHeight([table rectForRowAtIndexPath:indexPath]);
    // Generated materials reserve enough host height for the 48 pt disc and stock caption.
    // All unmarked callers retain the same size-aware UIKit artwork as before the fixed-size pass.
    if ([descriptor[@"appearance"] isEqual:@"full-size-delete"] && rowHeight < 48 + 32)
        return;
    UIColor *color = destructive ? UIColor.systemRedColor : UIColor.systemBlueColor;
    UIImage *artwork =
        OrotMaterialActionArtwork(icon, table.superview.traitCollection, rowHeight, color);
    if (artwork) {
        action.image = artwork;
        action.backgroundColor = UIColor.clearColor;
    }
}
