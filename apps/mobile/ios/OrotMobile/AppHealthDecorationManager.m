#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>
#import "AppHealthDecoration.h"

// Only the app's existing artwork is drawn here; this is not a general SVG renderer.

@implementation AppHealthDecoration
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.opaque = NO;
        self.userInteractionEnabled = NO;
        self.isAccessibilityElement = NO;
        self.accessibilityElementsHidden = YES;
        self.contentMode = UIViewContentModeRedraw;
        [self registerForTraitChanges:UITraitCollection.systemTraitsAffectingColorAppearance
                           withAction:@selector(setNeedsDisplay)];
    }
    return self;
}
- (void)setDecoration:(NSDictionary *)value {
    _decoration = [value copy];
    [self setNeedsDisplay];
}
- (void)setInkColor:(UIColor *)value {
    _inkColor = value;
    [self setNeedsDisplay];
}
- (void)setTrackColor:(UIColor *)value {
    _trackColor = value;
    [self setNeedsDisplay];
}

static void CenteredCanvas(CGContextRef ctx, CGRect bounds, CGFloat width, CGFloat height) {
    CGFloat scale = MIN(bounds.size.width / width, bounds.size.height / height);
    CGContextTranslateCTM(ctx, CGRectGetMidX(bounds) - width * scale / 2,
                          CGRectGetMidY(bounds) - height * scale / 2);
    CGContextScaleCTM(ctx, scale, scale);
}

// Original app icon silhouette and satellite, in the existing 1024pt art space.
static void DrawBrand(CGContextRef ctx) {
    CGContextSetFillColorWithColor(ctx, UIColor.whiteColor.CGColor);
    CGContextMoveToPoint(ctx, 732, 196);
    CGContextAddCurveToPoint(ctx, 552, 108, 338, 160, 225, 300);
    CGContextAddCurveToPoint(ctx, 100, 454, 130, 688, 295, 810);
    CGContextAddCurveToPoint(ctx, 455, 930, 679, 902, 811, 748);
    CGContextAddCurveToPoint(ctx, 913, 629, 914, 465, 826, 349);
    CGContextAddCurveToPoint(ctx, 784, 294, 738, 312, 746, 359);
    CGContextAddCurveToPoint(ctx, 752, 400, 721, 430, 678, 442);
    CGContextAddCurveToPoint(ctx, 663, 446, 663, 458, 678, 473);
    CGContextAddCurveToPoint(ctx, 735, 530, 712, 629, 650, 686);
    CGContextAddCurveToPoint(ctx, 572, 757, 442, 747, 367, 674);
    CGContextAddCurveToPoint(ctx, 288, 597, 285, 470, 354, 388);
    CGContextAddCurveToPoint(ctx, 438, 286, 585, 249, 705, 287);
    CGContextAddCurveToPoint(ctx, 758, 312, 772, 243, 732, 196);
    CGContextClosePath(ctx);
    CGContextFillPath(ctx);
    UIColor *satellite = [UIColor colorWithRed:182.0 / 255
                                         green:228.0 / 255
                                          blue:252.0 / 255
                                         alpha:1];
    CGContextSetFillColorWithColor(ctx, satellite.CGColor);
    CGContextFillEllipseInRect(ctx, CGRectMake(613, 302, 112, 112));
}
static CGGradientRef DecorationGradient(UIColor *color, CGFloat alpha1, CGFloat alpha2,
                                        CGFloat middle) {
    NSArray *colors = @[
        (id)[color colorWithAlphaComponent:alpha1].CGColor,
        (id)[color colorWithAlphaComponent:alpha2].CGColor,
        (id)[color colorWithAlphaComponent:0].CGColor
    ];
    CGFloat stops[] = {0, middle, 1};
    return CGGradientCreateWithColors(NULL, (__bridge CFArrayRef)colors, stops);
}

// The native drawing owns its artwork. Report mounted appearance inputs only;
// the cold-Overview consumer hashes them transiently, outside the view.
- (NSDictionary<NSString *, NSArray *> *)coldOverviewDrawingSnapshot {
    NSMutableArray *marks = [NSMutableArray array];
    NSString *kind = self.decoration[@"kind"];
    UIColor *ink = [self.inkColor resolvedColorWithTraitCollection:self.traitCollection];
    UIColor *track = [self.trackColor resolvedColorWithTraitCollection:self.traitCollection];
    CGRect b = self.bounds;
    if (!kind || CGRectIsEmpty(b))
        return @{@"labels" : @[], @"marks" : marks};
    NSArray *parts = @[];
    if ([kind isEqualToString:@"brand"])
        parts = @[ @"body", @"satellite" ];
    else if ([kind isEqualToString:@"startupHalo"] && ink)
        parts = @[ @"halo" ];
    else if ([kind isEqualToString:@"conversationFade"] && ink &&
             [self.decoration[@"stops"] count] == 3)
        parts = @[ @"fade" ];
    else if ([kind isEqualToString:@"progressRing"] && ink && track) {
        CGFloat fraction = [self.decoration[@"fraction"] doubleValue];
        parts = isfinite(fraction) && fraction > 0 ? @[ @"track", @"arc" ] : @[ @"track" ];
    } else if ([kind isEqualToString:@"calendar"] && ink)
        parts = @[ @"calendar" ];
    else if ([kind isEqualToString:@"replyTail"] && ink && track)
        parts = @[ @"fill", @"rim" ];
    if ([kind isEqualToString:@"horizontalGuides"] && ink) {
        for (NSDictionary *guide in self.decoration[@"guides"] ?: @[]) {
            [marks addObject:@{
                @"kind" : kind,
                @"guide" : guide,
                @"ink" : ink,
                @"size" : @[ @(CGRectGetWidth(b)), @(CGRectGetHeight(b)) ]
            }];
        }
    }
    for (NSString *part in parts)
        [marks addObject:@{
            @"part" : part,
            @"drawing" : self.decoration,
            @"ink" : (id)ink ?: NSNull.null,
            @"track" : (id)track ?: NSNull.null,
            @"size" : @[ @(CGRectGetWidth(b)), @(CGRectGetHeight(b)) ]
        }];
    return @{@"labels" : @[], @"marks" : marks};
}

- (void)drawRect:(CGRect)rect {
    [super drawRect:rect];
    CGContextRef ctx = UIGraphicsGetCurrentContext();
    CGRect b = self.bounds;
    if (!ctx || CGRectIsEmpty(b))
        return;
    NSString *kind = self.decoration[@"kind"];
    UIColor *ink = [self.inkColor resolvedColorWithTraitCollection:self.traitCollection];
    UIColor *track = [self.trackColor resolvedColorWithTraitCollection:self.traitCollection];
    CGContextSaveGState(ctx);
    if ([kind isEqualToString:@"brand"]) {
        CenteredCanvas(ctx, b, 1024, 1024);
        DrawBrand(ctx);
    } else if ([kind isEqualToString:@"startupHalo"] && ink) {
        // The SVG radius used independent fractions of width and height, not a circle.
        BOOL dark = [self.decoration[@"dark"] boolValue];
        CGGradientRef gradient = DecorationGradient(ink, dark ? .18 : .12, dark ? .07 : .045, .58);
        if (gradient) {
            CGContextTranslateCTM(ctx, CGRectGetWidth(b) * .5, CGRectGetHeight(b) * .46);
            CGContextScaleCTM(ctx, CGRectGetWidth(b) * .58, CGRectGetHeight(b) * .48);
            CGContextDrawRadialGradient(ctx, gradient, CGPointZero, 0, CGPointZero, 1,
                                        kCGGradientDrawsAfterEndLocation);
            CGGradientRelease(gradient);
        }
    } else if ([kind isEqualToString:@"conversationFade"] && ink) {
        BOOL bottom = [self.decoration[@"edge"] isEqualToString:@"bottom"];
        NSArray *stops = self.decoration[@"stops"];
        CGGradientRef gradient =
            stops.count == 3 ? DecorationGradient(ink, [stops[0] doubleValue],
                                                  [stops[1] doubleValue], [stops[2] doubleValue])
                             : NULL;
        if (gradient) {
            CGFloat y = CGRectGetHeight(b);
            CGContextDrawLinearGradient(ctx, gradient, CGPointMake(0, bottom ? y : 0),
                                        CGPointMake(0, bottom ? 0 : y), 0);
            CGGradientRelease(gradient);
        }
    } else if ([kind isEqualToString:@"progressRing"] && ink && track) {
        CenteredCanvas(ctx, b, 100, 100);
        CGContextSetLineWidth(ctx, 7);
        CGContextSetStrokeColorWithColor(ctx, track.CGColor);
        CGContextStrokeEllipseInRect(ctx, CGRectMake(6, 6, 88, 88));
        CGFloat fraction = [self.decoration[@"fraction"] doubleValue];
        if (isfinite(fraction) && fraction > 0) {
            CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
            CGContextSetLineCap(ctx, [self.decoration[@"rounded"] boolValue] ? kCGLineCapRound
                                                                             : kCGLineCapButt);
            CGContextAddArc(ctx, 50, 50, 44, -M_PI_2, -M_PI_2 + MIN(fraction, 1) * 2 * M_PI, 0);
            CGContextStrokePath(ctx);
        }
    } else if ([kind isEqualToString:@"calendar"] && ink) {
        CenteredCanvas(ctx, b, 24, 24);
        CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
        CGContextSetLineWidth(ctx, 2);
        CGContextSetLineCap(ctx, kCGLineCapRound);
        CGPathRef outline = CGPathCreateWithRoundedRect(CGRectMake(3, 5, 18, 16), 2, 2, NULL);
        CGContextAddPath(ctx, outline);
        CGPathRelease(outline);
        CGContextMoveToPoint(ctx, 7, 3);
        CGContextAddLineToPoint(ctx, 7, 7);
        CGContextMoveToPoint(ctx, 17, 3);
        CGContextAddLineToPoint(ctx, 17, 7);
        CGContextMoveToPoint(ctx, 3, 10);
        CGContextAddLineToPoint(ctx, 21, 10);
        CGContextStrokePath(ctx);
    } else if ([kind isEqualToString:@"replyTail"] && ink && track) {
        // The ninth painted point overlap is part of the current body-rim join.
        CenteredCanvas(ctx, b, 16, 9);
        CGContextSetFillColorWithColor(ctx, ink.CGColor);
        CGContextMoveToPoint(ctx, 1, 9);
        CGContextAddLineToPoint(ctx, 8, 1);
        CGContextAddLineToPoint(ctx, 15, 9);
        CGContextClosePath(ctx);
        CGContextFillPath(ctx);
        CGContextSetStrokeColorWithColor(ctx, track.CGColor);
        CGContextSetLineWidth(ctx, 1);
        CGContextSetLineJoin(ctx, kCGLineJoinRound);
        CGContextMoveToPoint(ctx, 1, 9);
        CGContextAddLineToPoint(ctx, 8, 1);
        CGContextAddLineToPoint(ctx, 15, 9);
        CGContextStrokePath(ctx);
    } else if ([kind isEqualToString:@"horizontalGuides"] && ink) {
        CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
        CGContextSetLineWidth(ctx, 1);
        for (NSDictionary *guide in self.decoration[@"guides"]) {
            CGFloat y = [guide[@"y"] doubleValue];
            if ([guide[@"relative"] boolValue])
                y *= CGRectGetHeight(b);
            NSArray *dash = guide[@"dash"];
            if (dash.count == 2) {
                CGFloat lengths[] = {[dash[0] doubleValue], [dash[1] doubleValue]};
                CGContextSetLineDash(ctx, 0, lengths, 2);
            } else
                CGContextSetLineDash(ctx, 0, NULL, 0);
            CGContextMoveToPoint(ctx, 0, y);
            CGContextAddLineToPoint(ctx, CGRectGetWidth(b), y);
            CGContextStrokePath(ctx);
        }
    }
    CGContextRestoreGState(ctx);
}
@end

@interface AppHealthDecorationManager : RCTViewManager
@end
@implementation AppHealthDecorationManager
RCT_EXPORT_MODULE(AppHealthDecoration)
RCT_EXPORT_VIEW_PROPERTY(decoration, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(inkColor, UIColor)
RCT_EXPORT_VIEW_PROPERTY(trackColor, UIColor)
- (UIView *)view {
    return [[AppHealthDecoration alloc] initWithFrame:CGRectZero];
}
@end
