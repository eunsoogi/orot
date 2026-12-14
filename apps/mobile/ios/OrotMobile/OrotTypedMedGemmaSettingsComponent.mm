#import <React/RCTViewComponentView.h>
#import <TargetConditionals.h>
#import "OrotTypedSettingsReactFactory.h"
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/ComponentDescriptors.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
// Keep the single native-only constructor local, as in ScheduleTimelineComponent.
@interface LocalMedGemmaSettingsControlManager : NSObject
+ (UIView *)makeProtectedSettingsContent;
+ (RCTReactNativeFactory *)currentSettingsReactFactory;
@end

@interface LocalMedGemmaSettingsControl : UIView
- (void)bindLiteratureConsentSender:(void (^)(BOOL (^)(void), void (^)(void)))sender;
@end
#endif

@interface OrotTypedMedGemmaSettingsComponent
    : RCTViewComponentView <RCTOrotTypedMedGemmaSettingsViewProtocol>
@end

@implementation OrotTypedMedGemmaSettingsComponent {
    BOOL _routeActive;
    BOOL _wantsWriter;
    uint64_t _connectionGeneration;
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    std::shared_ptr<orot::typed_settings::WriterBinding> _binding;
#endif
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
    return concreteComponentDescriptorProvider<OrotTypedMedGemmaSettingsComponentDescriptor>();
}

+ (BOOL)shouldBeRecycled {
    // The original Settings control, not its tag, owns its native operation.
    return NO;
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps {
    [super updateProps:props oldProps:oldProps];
    _routeActive = static_cast<const OrotTypedMedGemmaSettingsProps &>(*props).active;
    [self reconcileNativeContent];
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    [self reconcileNativeContent];
}

- (void)setHidden:(BOOL)hidden {
    [super setHidden:hidden];
    [self reconcileNativeContent];
}

- (void)setAlpha:(CGFloat)alpha {
    [super setAlpha:alpha];
    [self reconcileNativeContent];
}

- (void)reconcileNativeContent {
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    NSAssert(NSThread.isMainThread, @"Fabric Settings content must stay on UIKit's queue");
    if (!_routeActive || self.isHidden || self.alpha <= 0 || self.window == nil) {
        // Removing the exact native content enters its current cancellation hooks.
        ++_connectionGeneration;
        orot::typed_settings::DisconnectWriter(_binding);
        _binding.reset();
        [(LocalMedGemmaSettingsControl *)self.contentView bindLiteratureConsentSender:nil];
        self.contentView = nil;
    } else if (self.contentView == nil) {
        self.contentView = [LocalMedGemmaSettingsControlManager makeProtectedSettingsContent];
    }
    [self connectWriterIfReady];
#endif
}
- (void)handleCommand:(NSString *)commandName args:(NSArray *)args {
    RCTOrotTypedMedGemmaSettingsHandleCommand(self, commandName, args);
}

- (void)connectWriter {
    _wantsWriter = YES;
    [self connectWriterIfReady];
}

- (void)connectWriterIfReady {
#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
    if (!_wantsWriter || !_routeActive || self.isHidden || !self.window || !self.contentView ||
        _binding) {
        return;
    }
    const auto generation = ++_connectionGeneration;
    auto *factory = [LocalMedGemmaSettingsControlManager currentSettingsReactFactory];
    __weak OrotTypedMedGemmaSettingsComponent *weakSelf = self;
    _binding = orot::typed_settings::ConnectWriter(factory, self, self.tag, ^(bool admitted) {
      auto *view = weakSelf;
      if (!view || view->_connectionGeneration != generation || !view->_binding ||
          !view->_routeActive || view.isHidden || !view.window) {
          return;
      }
      if (!admitted) {
          orot::typed_settings::DisconnectWriter(view->_binding);
          view->_binding.reset();
          return;
      }
      auto *content = (LocalMedGemmaSettingsControl *)view.contentView;
      [content bindLiteratureConsentSender:^(BOOL (^current)(void), void (^finish)(void)) {
        auto *samePeer = weakSelf;
        auto *owner = [LocalMedGemmaSettingsControlManager currentSettingsReactFactory];
        if (!samePeer || samePeer->_connectionGeneration != generation || !samePeer->_routeActive ||
            samePeer.isHidden ||
            !orot::typed_settings::DeliverConfirmed(samePeer->_binding, owner, samePeer, current,
                                                    finish)) {
            finish();
        }
      }];
    });
#endif
}

@end
