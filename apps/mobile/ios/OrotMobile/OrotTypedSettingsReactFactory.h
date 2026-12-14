#import <TargetConditionals.h>

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
#import <React_RCTAppDelegate/RCTReactNativeFactory.h>

NS_ASSUME_NONNULL_BEGIN
/// Native launch only. There are no RN methods or JavaScript bindings here.
FOUNDATION_EXPORT RCTReactNativeFactory *
OrotMakeTypedSettingsReactFactory(id<RCTReactNativeFactoryDelegate> delegate);
/// Presentation gate only: no selection, download, or authorization is issued.
FOUNDATION_EXPORT BOOL OrotTypedGraphCanSelect(RCTReactNativeFactory *factory, UIView *view);
NS_ASSUME_NONNULL_END

#ifdef __cplusplus
#include <functional>
#include <jsi/jsi.h>
#include <memory>

@class ComposerGlassActionView;
@class ComposerGlassActionView;
@class OrotComposerTypedNativeSubmission;

namespace orot::litert {
struct PublicLiteratureNativePending;
class PublicLiteratureNativeWorker;
enum class PublicLiteratureWorkerOutcome;
} // namespace orot::litert

namespace orot::typed_settings {
class SelectedGraphPublication;
class SurfaceDelivery;
class TypedComposerWorkerOperation;
void InstallProductionComposerReceiver(facebook::jsi::Runtime &);
using RawComposerSubmission = std::function<void(
    facebook::jsi::Runtime &, OrotComposerTypedNativeSubmission *_Nullable, std::string)>;
using ConversationReceiver =
    std::function<void(facebook::jsi::Runtime &, std::shared_ptr<TypedComposerWorkerOperation>,
                       const facebook::jsi::Function &)>;

// Only the linked typed turn consumer can install this on the original JS runtime.
// Neither registry discovery nor a caller-supplied component prop is authority.
bool InstallTypedConversationReceiver(facebook::jsi::Runtime &runtime,
                                      ConversationReceiver receiver);
bool BindTypedConversationSubmit(RCTReactNativeFactory *_Nullable,
                                 ComposerGlassActionView *_Nullable, RawComposerSubmission);
std::shared_ptr<SurfaceDelivery> ConnectTypedComposer(RCTReactNativeFactory *_Nullable factory,
                                                      UIView *_Nullable peer,
                                                      ComposerGlassActionView *_Nullable action,
                                                      BOOL (^_Nonnull current)(void),
                                                      void (^_Nonnull connected)(BOOL));

/// Main-thread capture of the actual Fabric ancestor, never a caller tag.
std::shared_ptr<SurfaceDelivery> CaptureSurface(RCTReactNativeFactory *_Nullable factory,
                                                UIView *_Nullable nativeView);

/// Called on the main thread after exact frontmost review acceptance. The
/// native review must cancel the delivery when its view/scene lease retires.
bool DeliverSurfaceOnce(const std::shared_ptr<SurfaceDelivery> &delivery,
                        std::function<void(facebook::jsi::Runtime &)> accept);
bool SameSurfaceOwner(const std::shared_ptr<SurfaceDelivery> &,
                      const std::shared_ptr<SurfaceDelivery> &);
std::shared_ptr<SelectedGraphPublication>
BindCanonicalGraphPublication(facebook::jsi::Runtime &, const std::shared_ptr<SurfaceDelivery> &,
                              std::shared_ptr<orot::litert::PublicLiteratureNativeWorker>,
                              orot::litert::PublicLiteratureNativePending, std::string run,
                              std::string operation, std::string callLabel);
bool StageCanonicalGraphResult(const std::shared_ptr<SelectedGraphPublication> &,
                               facebook::jsi::Runtime &, const facebook::jsi::Object &) noexcept;
bool ConfirmCanonicalGraphReplay(const std::shared_ptr<SelectedGraphPublication> &,
                                 facebook::jsi::Runtime &,
                                 orot::litert::PublicLiteratureWorkerOutcome);
void CancelSurfaceDelivery(const std::shared_ptr<SurfaceDelivery> &delivery);

/// JS supplies a callback address for the mounted node, never an approval.
struct WriterBinding;

/// Only a private native conversation peer may bind its real composer view.
bool BindTypedConversationSubmit(
    RCTReactNativeFactory *_Nullable factory, ComposerGlassActionView *_Nonnull composer,
    std::function<void(facebook::jsi::Runtime &, OrotComposerTypedNativeSubmission *_Nullable)>
        receive);
std::shared_ptr<WriterBinding> ConnectWriter(RCTReactNativeFactory *_Nullable factory,
                                             UIView *_Nullable peer, NSInteger peerTag,
                                             void (^_Nullable connected)(bool));
void DisconnectWriter(const std::shared_ptr<WriterBinding> &binding);
bool DeliverConfirmed(const std::shared_ptr<WriterBinding> &binding,
                      RCTReactNativeFactory *_Nullable factory, UIView *_Nullable peer,
                      BOOL (^_Nullable current)(void), void (^_Nullable finish)(void));
} // namespace orot::typed_settings
#endif
#endif
