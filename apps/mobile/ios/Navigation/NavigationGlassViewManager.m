#import <React/RCTViewManager.h>
#import <React/RCTComponent.h>
#import <React/RCTView.h>
#import <React/UIView+React.h>
#import <UIKit/UIKit.h>
#import "MaterialSwipeActionArtwork.h"
#import "MaterialSwipeTableGeometry.h"
#import "SharedTrailingSwipe.h"
// React retains the actual row and its accessibility children. The one-row
// non-scrolling table owns only UIKit's trailing action presentation.
@interface MaterialSwipeSurface : RCTView <UITableViewDataSource, UITableViewDelegate>
@property(nonatomic, strong) UITableView *table;
@property(nonatomic, strong) UITableViewCell *cell;
@property(nonatomic, copy) NSArray<NSDictionary *> *materialActions;
@property(nonatomic) BOOL materialDisabled;
@property(nonatomic) CGFloat materialFaceRadius;
@property(nonatomic) BOOL materialRevealed;
@property(nonatomic) BOOL materialSwipeActive;
@property(nonatomic, copy) RCTDirectEventBlock onMaterialSwipeAction;
@property(nonatomic, copy) RCTDirectEventBlock onMaterialSwipeReveal;
@end

@implementation MaterialSwipeSurface
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        _table = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStyleInsetGrouped];
        _table.dataSource = self;
        _table.delegate = self;
        OrotUseMeasuredMaterialSwipeRow(_table);
        _cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleDefault
                                       reuseIdentifier:nil];
        _cell.backgroundColor = UIColor.clearColor;
        _cell.selectionStyle = UITableViewCellSelectionStyleNone;
        [self addSubview:_table];
    }
    return self;
}

- (void)didUpdateReactSubviews {
    // Fabric owns each child's frame; moving the view to the cell keeps its
    // existing press targets and prevents a second renderer from copying data.
    for (UIView *child in self.reactSubviews) {
        if (child.superview != self.cell.contentView)
            [self.cell.contentView addSubview:child];
    }
}
- (void)layoutSubviews {
    [super layoutSubviews];
    OrotLayoutMaterialSwipeTable(self.table, self.bounds, self.materialSwipeActive);
}
- (void)setMaterialDisabled:(BOOL)materialDisabled {
    _materialDisabled = materialDisabled;
    if (materialDisabled)
        [self.table setEditing:NO animated:NO];
}
- (void)setMaterialRevealed:(BOOL)materialRevealed {
    _materialRevealed = materialRevealed;
    if (!materialRevealed)
        [self.table setEditing:NO animated:YES];
}

- (void)tableView:(UITableView *)tableView willBeginEditingRowAtIndexPath:(NSIndexPath *)indexPath {
    self.materialSwipeActive = YES;
    OrotClipMaterialSwipeFace(self.cell, self.materialFaceRadius);
    if (self.onMaterialSwipeReveal)
        self.onMaterialSwipeReveal(@{@"revealed" : @YES});
}

- (void)tableView:(UITableView *)tableView didEndEditingRowAtIndexPath:(NSIndexPath *)indexPath {
    self.materialSwipeActive = NO;
    OrotClipMaterialSwipeFace(self.cell, 0);
    [self setNeedsLayout];
    if (self.onMaterialSwipeReveal)
        self.onMaterialSwipeReveal(@{@"revealed" : @NO});
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return 1;
}

- (UITableViewCell *)tableView:(UITableView *)tableView
         cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    return self.cell;
}

- (UISwipeActionsConfiguration *)tableView:(UITableView *)tableView
    trailingSwipeActionsConfigurationForRowAtIndexPath:(NSIndexPath *)indexPath {
    if (self.materialDisabled || self.materialActions.count == 0)
        return nil;
    NSMutableArray<UIContextualAction *> *actions = [NSMutableArray new];
    // UIKit places its first trailing action nearest the edge; preserve the
    // existing left-to-right Share, Delete order while retaining original indexes.
    [self.materialActions
        enumerateObjectsWithOptions:NSEnumerationReverse
                         usingBlock:^(NSDictionary *descriptor, NSUInteger index, BOOL *stop) {
                           NSString *label = descriptor[@"label"];
                           BOOL destructive = [descriptor[@"tone"] isEqual:@"destructive"];
                           NSString *title = destructive ? descriptor[@"caption"] : label;
                           __weak MaterialSwipeSurface *weakSelf = self;
                           UIContextualAction *action = [UIContextualAction
                               contextualActionWithStyle:destructive
                                                             ? UIContextualActionStyleDestructive
                                                             : UIContextualActionStyleNormal
                                                   title:title
                                                 handler:^(UIContextualAction *ignored,
                                                           UIView *view, void (^complete)(BOOL)) {
                                                   MaterialSwipeSurface *owner = weakSelf;
                                                   if (owner && !owner.materialDisabled &&
                                                       index < owner.materialActions.count &&
                                                       [owner.materialActions[index]
                                                           isEqual:descriptor] &&
                                                       owner.onMaterialSwipeAction)
                                                       owner.onMaterialSwipeAction(@{
                                                           @"index" : @(index),
                                                           @"actionID" : descriptor[@"testID"]
                                                               ?: @""
                                                       });
                                                   complete(YES);
                                                 }];
                           if (destructive)
                               action.accessibilityLabel = label;
                           else
                               action.backgroundColor = UIColor.systemBlueColor;
                           OrotApplyMaterialSwipeArtwork(action, descriptor, tableView, indexPath);
                           [actions addObject:action];
                         }];
    // Material actions require an explicit tap and retain their existing confirmation.
    return SharedTrailingSwipeConfiguration(actions, NO);
}
@end

@interface MaterialSwipeSurfaceManager : RCTViewManager
@end
@implementation MaterialSwipeSurfaceManager
RCT_EXPORT_MODULE(MaterialSwipeSurface)
RCT_EXPORT_VIEW_PROPERTY(materialActions, NSArray)
RCT_EXPORT_VIEW_PROPERTY(materialDisabled, BOOL)
RCT_EXPORT_VIEW_PROPERTY(materialFaceRadius, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(materialRevealed, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onMaterialSwipeAction, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onMaterialSwipeReveal, RCTDirectEventBlock)
+ (BOOL)requiresMainQueueSetup {
    return YES;
}
- (UIView *)view {
    return [MaterialSwipeSurface new];
}
@end
// The composer owns input and actions in React; this view supplies only native material.
@interface RCT_EXTERN_MODULE (ComposerGlassViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(rectangularMaterial, BOOL)
RCT_EXPORT_VIEW_PROPERTY(roundedBoxCornerRadius, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(taperedMaterialHeight, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(solidTaperBottomInset, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(tapersUpward, BOOL)
RCT_EXPORT_VIEW_PROPERTY(canvasColor, UIColor)
@end
// Inner section selection is independent of composer input and the app navigation rail.
@interface RCT_EXTERN_MODULE (SectionSelectionGlassViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(selectionTarget, NSDictionary)
@end

// UIKit owns the Send/Stop target; the adjacent ComposerGlassView supplies the field material.
@interface RCT_EXTERN_MODULE (ComposerGlassActionViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(busy, BOOL)
RCT_EXPORT_VIEW_PROPERTY(disabled, BOOL)
RCT_EXPORT_VIEW_PROPERTY(actionLabel, NSString)
RCT_EXPORT_VIEW_PROPERTY(actionTestID, NSString)
RCT_EXPORT_VIEW_PROPERTY(sendBackgroundColor, UIColor)
RCT_EXPORT_VIEW_PROPERTY(sendForegroundColor, UIColor)
RCT_EXPORT_VIEW_PROPERTY(onComposerPress, RCTDirectEventBlock)
@end

// Register the Swift view manager with React Native's UIKit view registry.
@interface RCT_EXTERN_MODULE (NavigationGlassViewManager, RCTViewManager)
// Rail placement travels with action descriptors so UIKit can move existing controls.
RCT_EXPORT_VIEW_PROPERTY(actions, NSArray)
// Page controls share the lane but never replace navigation's measured frame.
RCT_EXPORT_VIEW_PROPERTY(isPageDock, BOOL)
RCT_EXPORT_VIEW_PROPERTY(pageMetricsRequest, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(onPageMetrics, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onAction, RCTBubblingEventBlock)
// A committed overlay move requests fresh UIKit measurement, not a navigation frame.
RCT_EXPORT_VIEW_PROPERTY(geometryLayoutRevision, NSString)
RCT_EXPORT_VIEW_PROPERTY(layoutMode, NSString)
RCT_EXPORT_VIEW_PROPERTY(railTopInset, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(railBackTopInset, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(railBottomInset, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(railRightInset, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(railAvailableHeight, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(scrollRailPlan, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(shortRailMountRequest, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(onShortRailMount, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(railActionOwner, NSString)
RCT_EXPORT_VIEW_PROPERTY(bottomHeight, CGFloat)
@end

// Deliver window and reserved-region changes from the full-window geometry sensor.
@interface RCT_EXTERN_MODULE (NavigationGeometryViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(onGeometryChange, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onLocalSurfaceChange, RCTDirectEventBlock)
@end
@interface RCT_EXTERN_MODULE (NavigationLocalSurfaceViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(onLocalSurfaceChange, RCTDirectEventBlock)
@end
@interface OrotAppMetadata : NSObject <RCTBridgeModule>
@end
@implementation OrotAppMetadata
RCT_EXPORT_MODULE(OrotAppMetadata)
+ (BOOL)requiresMainQueueSetup {
    return YES;
}
- (NSDictionary *)constantsToExport {
    // The installed bundle, not a package dependency, owns the version.
    return @{
        @"version" :
                [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleShortVersionString"]
            ?: @""
    };
}
@end

// Render SF Symbols as native images; labels stay on their containing controls.
@interface RCT_EXTERN_MODULE (AppSymbolViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(symbolName, NSString)
RCT_EXPORT_VIEW_PROPERTY(pointSize, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(tintColor, UIColor)
@end

// Progress follows the lifetime of its mounted UIKit view, including React reuse.
@interface RCT_EXTERN_MODULE (AppProgressViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(active, BOOL)
RCT_EXPORT_VIEW_PROPERTY(large, BOOL)
RCT_EXPORT_VIEW_PROPERTY(color, UIColor)
@end

@interface RCT_EXTERN_MODULE (GlassIconButtonManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(navigationAction, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(visualScale, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(symbolName, NSString)
RCT_EXPORT_VIEW_PROPERTY(actionLabel, NSString)
RCT_EXPORT_VIEW_PROPERTY(actionHint, NSString)
RCT_EXPORT_VIEW_PROPERTY(actionTestID, NSString)
RCT_EXPORT_VIEW_PROPERTY(disabled, BOOL)
RCT_EXPORT_VIEW_PROPERTY(busy, BOOL)
RCT_EXPORT_VIEW_PROPERTY(actionSelected, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onGlassIconPress, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(selector, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(onMenuChoice, RCTDirectEventBlock)
@end
