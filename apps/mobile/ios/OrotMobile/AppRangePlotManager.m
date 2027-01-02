#import <React/RCTConvert.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>
#import "OrotColdOverviewDrawingSource.h"

@interface AppRangePlot : UIView <OrotColdOverviewDrawingSource>
@property(nonatomic, copy) NSDictionary *drawing;
@end

// These routines draw only the existing app range-plot semantics. Time/value projection
// and selection ownership remain in the shared TypeScript chart layer.
static CGFloat RangeNumber(NSDictionary *data, NSString *key) { return [data[key] doubleValue]; }
static UIColor *RangeColor(NSDictionary *data, NSString *key) {
    return [RCTConvert UIColor:data[key]];
}
static void RangeStroke(CGContextRef ctx, CGFloat x1, CGFloat y1, CGFloat x2, CGFloat y2,
                        CGFloat width, UIColor *color, BOOL round, const CGFloat *dash, size_t n) {
    if (!color)
        return;
    CGContextSetStrokeColorWithColor(ctx, color.CGColor);
    CGContextSetLineWidth(ctx, width);
    CGContextSetLineCap(ctx, round ? kCGLineCapRound : kCGLineCapButt);
    CGContextSetLineDash(ctx, 0, dash, n);
    CGContextMoveToPoint(ctx, x1, y1);
    CGContextAddLineToPoint(ctx, x2, y2);
    CGContextStrokePath(ctx);
}
static void RangeDot(CGContextRef ctx, CGFloat x, CGFloat y, CGFloat radius, UIColor *color) {
    if (!color)
        return;
    CGContextSetFillColorWithColor(ctx, color.CGColor);
    CGContextFillEllipseInRect(ctx, CGRectMake(x - radius, y - radius, radius * 2, radius * 2));
}
static void DrawRangeMark(CGContextRef ctx, NSDictionary *mark) {
    CGFloat x = RangeNumber(mark, @"x"), high = RangeNumber(mark, @"high");
    CGFloat low = RangeNumber(mark, @"low"), mean = RangeNumber(mark, @"mean");
    UIColor *color = RangeColor(mark, @"color"), *contrast = RangeColor(mark, @"contrast");
    if (!color || !contrast)
        return;
    NSString *kind = mark[@"kind"];
    if ([kind isEqualToString:@"daily"]) {
        if (high != low)
            RangeStroke(ctx, x, high, x, low, 1.5, color, YES, NULL, 0);
        if ([mark[@"hollow"] boolValue]) {
            CGPathRef path =
                CGPathCreateWithRoundedRect(CGRectMake(x - 2.5, mean - 2.5, 5, 5), 1, 1, NULL);
            CGContextAddPath(ctx, path);
            CGPathRelease(path);
            CGContextSetFillColorWithColor(ctx, contrast.CGColor);
            CGContextSetStrokeColorWithColor(ctx, color.CGColor);
            CGContextSetLineWidth(ctx, 1.5);
            CGContextSetLineDash(ctx, 0, NULL, 0);
            CGContextDrawPath(ctx, kCGPathFillStroke);
        } else
            RangeDot(ctx, x, mean, 2.5, color);
    } else if ([kind isEqualToString:@"outline"]) {
        CGFloat outline = RangeNumber(mark, @"outline");
        if (high == low) {
            CGFloat half = RangeNumber(mark, @"half");
            CGContextMoveToPoint(ctx, x, mean - half);
            CGContextAddLineToPoint(ctx, x + half, mean);
            CGContextAddLineToPoint(ctx, x, mean + half);
            CGContextAddLineToPoint(ctx, x - half, mean);
            CGContextClosePath(ctx);
            CGContextSetFillColorWithColor(ctx, contrast.CGColor);
            CGContextSetStrokeColorWithColor(ctx, color.CGColor);
            CGContextSetLineWidth(ctx, outline);
            CGContextSetLineJoin(ctx, kCGLineJoinMiter);
            CGContextSetLineDash(ctx, 0, NULL, 0);
            CGContextDrawPath(ctx, kCGPathFillStroke);
        } else {
            CGFloat width = RangeNumber(mark, @"width");
            RangeStroke(ctx, x, high, x, low, width, color, YES, NULL, 0);
            RangeStroke(ctx, x, high, x, low, width - 2 * outline, contrast, YES, NULL, 0);
            RangeStroke(ctx, x - width / 2, mean, x + width / 2, mean, outline, color, NO, NULL, 0);
        }
    } else {
        CGFloat stroke = RangeNumber(mark, @"stroke");
        if ([kind isEqualToString:@"flat"])
            RangeStroke(ctx, x - RangeNumber(mark, @"flatHalfWidth"), mean,
                        x + RangeNumber(mark, @"flatHalfWidth"), mean, MIN(stroke, 6), color, YES,
                        NULL, 0);
        else if ([kind isEqualToString:@"single"])
            RangeDot(ctx, x, mean, stroke / 2, color);
        else if ([kind isEqualToString:@"span"]) {
            RangeStroke(ctx, x, high, x, low, stroke, color, YES, NULL, 0);
            RangeDot(ctx, x, mean, MAX(1, stroke * .3), contrast);
        }
    }
}
@implementation AppRangePlot
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.opaque = NO;
        self.userInteractionEnabled = NO;
        self.isAccessibilityElement = NO;
        self.accessibilityElementsHidden = YES;
        self.contentMode = UIViewContentModeRedraw;
    }
    return self;
}
- (void)setDrawing:(NSDictionary *)drawing {
    _drawing = [drawing copy];
    [self setNeedsDisplay];
}
// Observe the same mounted drawing inputs that drawRect consumes. Text values
// are separate from their appearance; no source-record identities are exposed.
- (NSDictionary<NSString *, NSArray *> *)coldOverviewDrawingSnapshot {
    NSDictionary *drawing = self.drawing;
    NSMutableArray *labels = [NSMutableArray array], *marks = [NSMutableArray array];
    if (!drawing || CGRectIsEmpty(self.bounds))
        return @{@"labels" : labels, @"marks" : marks};
    for (NSNumber *position in drawing[@"guides"] ?: @[]) {
        [marks addObject:@{
            @"part" : @"guide",
            @"y" : position,
            @"end" : drawing[@"guideEnd"] ?: @0,
            @"dash" : drawing[@"dashedGuides"] ?: @NO,
            @"color" : drawing[@"guideColor"] ?: @0
        }];
    }
    for (NSDictionary *trend in drawing[@"trends"] ?: @[]) {
        [marks addObject:trend];
    }
    for (NSDictionary *mark in drawing[@"marks"] ?: @[]) {
        NSString *kind = mark[@"kind"];
        BOOL flat = RangeNumber(mark, @"high") == RangeNumber(mark, @"low");
        NSArray *parts = @[];
        if ([kind isEqualToString:@"daily"])
            parts = flat ? @[ @"mean" ] : @[ @"range", @"mean" ];
        else if ([kind isEqualToString:@"outline"])
            parts = flat ? @[ @"outline" ] : @[ @"outer", @"inner", @"mean" ];
        else if ([kind isEqualToString:@"span"])
            parts = @[ @"range", @"mean" ];
        else if ([kind isEqualToString:@"single"] || [kind isEqualToString:@"flat"])
            parts = @[ @"mark" ];
        if (!RangeColor(mark, @"color") || !RangeColor(mark, @"contrast"))
            continue;
        for (NSString *part in parts)
            [marks addObject:@{@"part" : part, @"drawing" : mark}];
    }
    if ([RCTConvert UIColor:drawing[@"labelColor"]] && RangeNumber(drawing, @"fontSize") > 0) {
        for (NSDictionary *label in drawing[@"labels"] ?: @[]) {
            NSString *text = label[@"text"];
            if (text.length)
                [labels addObject:text];
            NSMutableDictionary *style = [label mutableCopy];
            [style removeObjectForKey:@"text"];
            [marks addObject:@{
                @"part" : @"label",
                @"style" : style,
                @"color" : drawing[@"labelColor"],
                @"fontSize" : drawing[@"fontSize"]
            }];
        }
    }
    return @{@"labels" : labels, @"marks" : marks};
}
- (void)drawRect:(CGRect)rect {
    [super drawRect:rect];
    CGContextRef ctx = UIGraphicsGetCurrentContext();
    if (!ctx || CGRectIsEmpty(self.bounds))
        return;
    CGContextSaveGState(ctx);
    CGFloat guideDash[] = {2, 3}, gapDash[] = {4, 4};
    BOOL dashed = [self.drawing[@"dashedGuides"] boolValue];
    for (NSNumber *position in self.drawing[@"guides"]) {
        CGFloat y = position.doubleValue;
        RangeStroke(ctx, 0, y, RangeNumber(self.drawing, @"guideEnd"), y, 1,
                    RangeColor(self.drawing, @"guideColor"), NO, dashed ? guideDash : NULL,
                    dashed ? 2 : 0);
    }
    for (NSDictionary *trend in self.drawing[@"trends"]) {
        BOOL gap = [trend[@"gap"] boolValue];
        RangeStroke(ctx, RangeNumber(trend, @"x1"), RangeNumber(trend, @"y1"),
                    RangeNumber(trend, @"x2"), RangeNumber(trend, @"y2"), 1.5,
                    RangeColor(trend, @"color"), NO, gap ? gapDash : NULL, gap ? 2 : 0);
    }
    for (NSDictionary *mark in self.drawing[@"marks"])
        DrawRangeMark(ctx, mark);
    UIColor *textColor = [RCTConvert UIColor:self.drawing[@"labelColor"]];
    CGFloat fontSize = RangeNumber(self.drawing, @"fontSize");
    if (textColor && fontSize > 0) {
        UIFont *font = [UIFont systemFontOfSize:fontSize];
        NSDictionary *attributes =
            @{NSFontAttributeName : font, NSForegroundColorAttributeName : textColor};
        // Existing formatted axis strings and baselines are authoritative. Native metrics
        // must be compared with the old SVG text bounds on compact and large text.
        for (NSDictionary *label in self.drawing[@"labels"]) {
            NSString *text = label[@"text"];
            CGFloat x = RangeNumber(label, @"x"), baseline = RangeNumber(label, @"baseline");
            CGFloat width = [text sizeWithAttributes:attributes].width;
            NSString *anchor = label[@"anchor"];
            if ([anchor isEqualToString:@"end"])
                x -= width;
            else if ([anchor isEqualToString:@"middle"])
                x -= width / 2;
            [text drawAtPoint:CGPointMake(x, baseline - font.ascender) withAttributes:attributes];
        }
    }
    CGContextRestoreGState(ctx);
}
@end

@interface AppRangePlotManager : RCTViewManager
@end
@implementation AppRangePlotManager
RCT_EXPORT_MODULE(AppRangePlot)
RCT_EXPORT_VIEW_PROPERTY(drawing, NSDictionary)
- (UIView *)view {
    return [[AppRangePlot alloc] initWithFrame:CGRectZero];
}
@end
