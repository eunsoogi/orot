#pragma once

#import <UIKit/UIKit.h>

// Supply only artwork; UIKit still owns the action's bounds, caption, and touch handling.
// A square image keeps the red disc independent of the height of the owning row.
static UIImage *OrotMaterialDeleteArtwork(UIImage *symbol, UITraitCollection *traits,
                                          CGFloat rowHeight) {
    if (!symbol || symbol.size.width <= 0 || symbol.size.height <= 0)
        return nil;
    // Leave space for UIKit's caption and insets on compact material rows.
    const CGFloat diameter = MIN(48, rowHeight - 32);
    if (diameter < 28)
        return nil;
    const CGFloat glyphSize = MIN(20, diameter / 2);
    CGRect circle = CGRectMake(0, 0, diameter, diameter);
    UIColor *fill = [UIColor.systemRedColor resolvedColorWithTraitCollection:traits];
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

// A single artwork holds the localized visible caption without asking UIKit
// to reserve a separate image slot and caption on short rows. Accessibility
// continues to use the original full action label, not image text.
static UIImage *OrotFixedMaterialDeleteArtwork(UIImage *symbol, NSString *caption,
                                               UITraitCollection *traits) {
    if (!symbol || symbol.size.width <= 0 || symbol.size.height <= 0 || caption.length == 0)
        return nil;
    const CGFloat diameter = 48;
    const CGFloat glyphSize = 16;
    CGRect circle = CGRectMake(0, 0, diameter, diameter);
    NSDictionary *attributes = @{
        NSFontAttributeName : [UIFont systemFontOfSize:11 weight:UIFontWeightSemibold],
        NSForegroundColorAttributeName : UIColor.whiteColor,
    };
    CGSize captionSize = [caption sizeWithAttributes:attributes];
    // A translated label that cannot fit stays UIKit text, never scaled to illegibility.
    if (captionSize.width > 36 || captionSize.height > 15)
        return nil;
    UIColor *fill = [UIColor.systemRedColor resolvedColorWithTraitCollection:traits];
    UIImage *glyph = [symbol imageWithTintColor:UIColor.whiteColor
                                  renderingMode:UIImageRenderingModeAlwaysOriginal];
    CGFloat factor = glyphSize / MAX(glyph.size.width, glyph.size.height);
    CGSize glyphBounds = CGSizeMake(glyph.size.width * factor, glyph.size.height * factor);
    CGRect glyphRect = CGRectMake((diameter - glyphBounds.width) / 2, 17 - glyphBounds.height / 2,
                                  glyphBounds.width, glyphBounds.height);
    UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:circle.size];
    UIImage *artwork = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
      [fill setFill];
      [[UIBezierPath bezierPathWithOvalInRect:circle] fill];
      [glyph drawInRect:glyphRect];
      [caption drawAtPoint:CGPointMake((diameter - captionSize.width) / 2, 27)
            withAttributes:attributes];
    }];
    return [artwork imageWithRenderingMode:UIImageRenderingModeAlwaysOriginal];
}
/// Only the painted icon and backdrop change; the original UIKit action stays interactive.
static void OrotApplyMaterialSwipeArtwork(UIContextualAction *action, NSString *symbol,
                                          UITableView *table, NSIndexPath *indexPath) {
    UIImage *icon = [UIImage systemImageNamed:symbol];
    action.image = icon;
    if (action.style != UIContextualActionStyleDestructive)
        return;
    CGFloat rowHeight = CGRectGetHeight([table rectForRowAtIndexPath:indexPath]);
    UITraitCollection *traits = table.superview.traitCollection;
    UIImage *fixed = nil;
    if (rowHeight >= 64 &&
        !UIContentSizeCategoryIsAccessibilityCategory(traits.preferredContentSizeCategory))
        fixed = OrotFixedMaterialDeleteArtwork(icon, action.title, traits);
    if (fixed) {
        action.title = nil;
        action.image = fixed;
        action.backgroundColor = UIColor.clearColor;
        return;
    }
    UIImage *artwork = OrotMaterialDeleteArtwork(icon, traits, rowHeight);
    if (artwork) {
        action.image = artwork;
        action.backgroundColor = UIColor.clearColor;
    }
}
