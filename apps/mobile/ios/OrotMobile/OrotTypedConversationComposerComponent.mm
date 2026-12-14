#import <React/RCTConversions.h>
#import <React/RCTViewComponentView.h>
#import <TargetConditionals.h>
#import "OrotTypedSettingsReactFactory.h"
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/ComponentDescriptors.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/EventEmitters.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
@interface LocalMedGemmaSettingsControlManager : NSObject
+ (RCTReactNativeFactory *)currentSettingsReactFactory;
@end

@interface ComposerGlassActionView : UIView
+ (instancetype)makeTypedComposerContent;
@property(nonatomic) BOOL busy;
@property(nonatomic) BOOL disabled;
@property(nonatomic, copy) NSString *actionLabel;
@property(nonatomic, copy) NSString *actionTestID;
- (void)applyTypedDraft:(NSString *)draft eligible:(BOOL)eligible graphBusy:(BOOL)busy;
@property(nonatomic, nullable) UIColor *sendBackgroundColor;
@property(nonatomic, nullable) UIColor *sendForegroundColor;
@property(nonatomic, copy) void (^onComposerPress)(NSDictionary *);
- (void)disconnectTypedSubmit;
@end
#endif

@interface OrotTypedConversationComposerComponent
    : RCTViewComponentView <RCTOrotTypedConversationComposerViewProtocol>
@end

@implementation OrotTypedConversationComposerComponent {
    BOOL _wantsSubmission;
    BOOL _connected;
    BOOL _connecting;
    BOOL _connectAfterRefusal;
    BOOL _requiresTypedSubmit;
    uint64_t _windowEpoch;
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    std::shared_ptr<orot::typed_settings::SurfaceDelivery> _delivery;
#endif
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
    return concreteComponentDescriptorProvider<OrotTypedConversationComposerComponentDescriptor>();
}

+ (BOOL)shouldBeRecycled {
    return NO;
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps {
    [super updateProps:props oldProps:oldProps];
    [self reconcileComposer];
}

- (void)willMoveToWindow:(UIWindow *)nextWindow {
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    if (nextWindow != self.window)
        [self disconnectSubmission];
#endif
    [super willMoveToWindow:nextWindow];
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    [self reconcileComposer];
}

- (void)setHidden:(BOOL)hidden {
    [super setHidden:hidden];
    [self reconcileComposer];
}

- (void)setAlpha:(CGFloat)alpha {
    [super setAlpha:alpha];
    [self reconcileComposer];
}

- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event {
    auto *content = self.contentView;
    return content ? [content hitTest:[self convertPoint:point toView:content] withEvent:event]
                   : nil;
}

- (void)handleCommand:(NSString *)commandName args:(NSArray *)args {
    RCTOrotTypedConversationComposerHandleCommand(self, commandName, args);
}

- (void)connectSubmission {
    _wantsSubmission = YES;
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    if (_delivery && !orot::typed_settings::SurfaceDeliveryCurrent(_delivery)) {
        // Native unregistration retired this exact generation, not the peer.
        // Reset its UIKit state before starting the same peer's successor.
        [self disconnectSubmission];
    } else if (_connecting) {
        // The first attempt may not have seen this registration yet.
        _connectAfterRefusal = YES;
    }
#endif
    [self reconcileComposer];
}

- (void)disconnectSubmission {
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    ++_windowEpoch;
    _connected = _connecting = _connectAfterRefusal = NO;
    orot::typed_settings::CancelSurfaceDelivery(_delivery);
    _delivery.reset();
    [(ComposerGlassActionView *)self.contentView disconnectTypedSubmit];
    self.contentView = nil;
#endif
}

- (void)reconcileComposer {
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    auto *action = (ComposerGlassActionView *)self.contentView;
    if (self.isHidden || self.alpha <= 0 || !self.window) {
        [self disconnectSubmission];
        return;
    }
    if (!action) {
        action = [ComposerGlassActionView makeTypedComposerContent];
        self.contentView = action;
        __weak OrotTypedConversationComposerComponent *weakSelf = self;
        action.onComposerPress = ^(NSDictionary *event) {
          [weakSelf publishStockPress];
        };
    }
    const auto &props = static_cast<const OrotTypedConversationComposerProps &>(*_props);
    action.busy = props.busy;
    _requiresTypedSubmit = props.typedDraftEligible && !props.busy;
    action.disabled = props.disabled || (_requiresTypedSubmit && !_connected);
    action.actionLabel = RCTNSStringFromString(props.actionLabel);
    action.actionTestID = RCTNSStringFromString(props.actionTestID);
    [action applyTypedDraft:RCTNSStringFromString(props.draft)
                   eligible:props.typedDraftEligible
                  graphBusy:props.graphBusy];
    action.sendBackgroundColor = RCTUIColorFromSharedColor(props.sendBackgroundColor);
    action.sendForegroundColor = RCTUIColorFromSharedColor(props.sendForegroundColor);
    if (!_wantsSubmission || _connected || _connecting)
        return;
    _connecting = YES;
    const auto epoch = _windowEpoch;
    __weak OrotTypedConversationComposerComponent *weakSelf = self;
    __weak ComposerGlassActionView *weakAction = action;
    _delivery = orot::typed_settings::ConnectTypedComposer(
        [LocalMedGemmaSettingsControlManager currentSettingsReactFactory], self, action,
        ^BOOL {
          auto *view = weakSelf;
          return view && view->_windowEpoch == epoch && view.window && !view.isHidden &&
                 view.alpha > 0 && view.contentView == weakAction;
        },
        ^(BOOL bound) {
          auto *view = weakSelf;
          if (!view || view->_windowEpoch != epoch || view.contentView != weakAction)
              return;
          view->_connected = bound;
          view->_connecting = NO;
          const bool retry = view->_connectAfterRefusal;
          view->_connectAfterRefusal = NO;
          if (bound || retry)
              [view reconcileComposer];
        });
#endif
}

- (void)publishStockPress {
    // A refused or retired typed press must not fall through to another model.
    if (_requiresTypedSubmit || !_eventEmitter)
        return;
    static_cast<const OrotTypedConversationComposerEventEmitter &>(*_eventEmitter)
        .onStockComposerPress({});
}

@end
