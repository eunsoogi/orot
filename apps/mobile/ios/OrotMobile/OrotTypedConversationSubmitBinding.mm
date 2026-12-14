#import "OrotTypedSettingsReactFactory.h"

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
#import <React/RCTBridgeModule.h>
#import <ReactCommon/RCTHost.h>

@class ConversationExecutionModule;

@interface OrotComposerTypedNativeSubmission : NSObject
@property(nonatomic, readonly) NSString *pressedDraft;
- (void)retire;
@end

@interface ComposerGlassActionView : UIView
- (void)bindTypedSubmitWithExecution:(ConversationExecutionModule *)execution
                       peerIsCurrent:(BOOL (^)(UIView *))peerIsCurrent
                             receive:
                                 (void (^)(OrotComposerTypedNativeSubmission *_Nullable))receive;
@end

namespace orot::typed_settings {
bool BindTypedConversationSubmit(RCTReactNativeFactory *factory, ComposerGlassActionView *composer,
                                 RawComposerSubmission receive) {
    if (![NSThread isMainThread] || !factory || !composer || !receive)
        return false;
    auto origin = CaptureSurface(factory, composer);
    if (!origin)
        return false;
    auto *host = factory.rootViewFactory.reactHost;
    auto *execution = [host.moduleRegistry moduleForName:"ConversationExecutionModule"
                                   lazilyLoadIfNecessary:NO];
    if (!execution || ![execution isKindOfClass:NSClassFromString(@"ConversationExecutionModule")])
        return false;

    __weak RCTReactNativeFactory *weakFactory = factory;
    __weak ComposerGlassActionView *weakComposer = composer;
    [composer bindTypedSubmitWithExecution:execution
        peerIsCurrent:^BOOL(UIView *view) {
          return view == weakComposer &&
                 SameSurfaceOwner(origin, CaptureSurface(weakFactory, view));
        }
        receive:^(OrotComposerTypedNativeSubmission *_Nullable submission) {
          NSData *utf8 = [submission.pressedDraft dataUsingEncoding:NSUTF8StringEncoding
                                               allowLossyConversion:NO];
          if (submission && (!utf8.length || utf8.length > 16 * 1024)) {
              [submission retire];
              return;
          }
          std::string draft = utf8.length
                                  ? std::string(static_cast<const char *>(utf8.bytes), utf8.length)
                                  : std::string{};
          auto *view = weakComposer;
          auto submit = CaptureSurface(weakFactory, view);
          if (!SameSurfaceOwner(origin, submit) ||
              !DeliverSurfaceOnce(submit, [receive, submission, draft = std::move(draft)](
                                              facebook::jsi::Runtime &runtime) {
                  receive(runtime, submission, draft);
              })) {
              [submission retire];
          }
        }];
    return true;
}
} // namespace orot::typed_settings
#endif
