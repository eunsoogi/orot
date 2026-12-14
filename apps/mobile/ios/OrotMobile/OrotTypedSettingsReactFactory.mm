#import "OrotTypedSettingsReactFactory.h"

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && TARGET_OS_IOS && !TARGET_OS_SIMULATOR &&                \
    !TARGET_OS_MACCATALYST
#import <ReactCommon/RCTHost.h>
#import <React/RCTFabricSurface.h>
#import <React/RCTSurfacePresenter.h>
#import <React/RCTSurfaceView.h>
#include "MedGemmaNativeProof/LocalMedGemmaPublicLiteratureWorker.h"
#include "OrotSignedTypedGraphBootstrap.h"

#include <ReactCommon/TurboModule.h>
#include <react/bridging/CallbackWrapper.h>
#include <optional>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>

namespace {
using facebook::jsi::Runtime;

/// Private key within the originating JS runtime, not a global or a JS property.
constexpr facebook::jsi::UUID kTypedSettingsRuntime{0x48690d5b, 0x6b05, 0x4271, 0x8cd9,
                                                    0x903d6fe0b83e};

struct Lifetime {
    std::atomic_bool current{true};
    std::atomic_bool selectedGraphReady{false};
};

namespace jsi = facebook::jsi;
using facebook::react::CallbackWrapper;
using facebook::react::CallInvoker;
using facebook::react::TurboModule;

struct WriterEntry;
struct MountedConversationClient {
    NSInteger tag;
    std::weak_ptr<CallbackWrapper> receive;
    std::atomic_bool live{true};
    std::function<void()> disconnect;
};
struct Registration {
    std::shared_ptr<Lifetime> lifetime = std::make_shared<Lifetime>();
    std::shared_ptr<WriterEntry> writer;
    orot::typed_settings::ConversationReceiver conversation;
    std::weak_ptr<orot::typed_settings::SelectedGraphPublication> publication;
    bool graphBootstrapConsumed = false;
    std::unique_ptr<orot::typed_graph_bootstrap::Capsule> graphCapsule;
    std::shared_ptr<MountedConversationClient> conversationClient;

    ~Registration() { lifetime->current.store(false, std::memory_order_release); }
};
bool CurrentRuntime(const std::shared_ptr<Registration> &registration,
                    const std::shared_ptr<Lifetime> &expected, const std::atomic_bool &cancelled) {
    return registration && registration->lifetime == expected &&
           expected->current.load(std::memory_order_acquire) &&
           !cancelled.load(std::memory_order_acquire);
}
} // namespace

#include "OrotTypedMedGemmaSettingsWriter.h"
#include "OrotTypedConversationStartup.h"

@interface RCTReactNativeFactory (OrotExistingTurboModuleDispatch)
- (std::shared_ptr<TurboModule>)getTurboModule:(const std::string &)name
                                     jsInvoker:(std::shared_ptr<CallInvoker>)invoker;
@end

@interface OrotTypedSettingsReactFactory : RCTReactNativeFactory
- (std::shared_ptr<Lifetime>)currentRuntimeForHost:(RCTHost *)host;
@end

@implementation OrotTypedSettingsReactFactory {
    std::mutex _runtimeLock;
    std::weak_ptr<Lifetime> _latestRuntime;
    __weak RCTHost *_runtimeHost;
}

// RCTRootViewFactory is created by the base factory with self as its host
// delegate. Do not depend on hostDidStart installing a late runtime delegate.
- (void)host:(RCTHost *)host didInitializeRuntime:(Runtime &)runtime {
    auto registration = std::make_shared<Registration>();
    {
        std::lock_guard<std::mutex> guard(_runtimeLock);
        if (auto previous = _latestRuntime.lock()) {
            previous->current.store(false, std::memory_order_release);
        }
        _latestRuntime = registration->lifetime;
        _runtimeHost = host;
    }
    // RN calls this hook on the JS thread. The runtime owns teardown even if
    // native owners retain its lifetime token, and no runtime address escapes.
    runtime.setRuntimeData(kTypedSettingsRuntime, registration);
}

- (std::shared_ptr<Lifetime>)currentRuntimeForHost:(RCTHost *)host {
    std::lock_guard<std::mutex> guard(_runtimeLock);
    return _runtimeHost == host ? _latestRuntime.lock() : nullptr;
}

- (std::shared_ptr<TurboModule>)getTurboModule:(const std::string &)name
                                     jsInvoker:(std::shared_ptr<CallInvoker>)invoker {
    if (name == "OrotTypedConversationComposerCapability") {
        return MakeTypedConversationStartup(std::move(invoker));
    }
    if (name == "OrotTypedMedGemmaSettingsWriter") {
        return MakeTypedSettingsWriter(std::move(invoker));
    }
    return [super getTurboModule:name jsInvoker:std::move(invoker)];
}

- (void)dealloc {
    std::lock_guard<std::mutex> guard(_runtimeLock);
    if (auto lifetime = _latestRuntime.lock()) {
        lifetime->current.store(false, std::memory_order_release);
    }
}

@end

#include "OrotTypedGraphBundleObserver.h"

@interface OrotLocalMedGemmaTypedSelectionWitness (OrotSelectedComposerCurrentness)
- (BOOL)isCurrent;
@end
@interface OrotComposerTypedNativeSubmission : NSObject
- (void)retire;
- (BOOL)beginGraphOwnership;
- (void)claimTypedSelectionWithCompletion:
    (void (^)(OrotLocalMedGemmaTypedSelectionWitness *_Nullable))completion;
@end

namespace orot::typed_settings {
class SurfaceDelivery {
  public:
    __weak UIView *view;
    __weak UIWindow *window;
    __weak RCTFabricSurface *surface;
    __weak RCTHost *host;
    facebook::react::RuntimeExecutor executor;
    std::shared_ptr<Lifetime> lifetime;
    std::atomic_bool cancelled{false};
    std::atomic_bool submitted{false};
};

static RCTFabricSurface *CurrentSurface(UIView *view) {
    for (UIView *parent = view.superview; parent != nil; parent = parent.superview) {
        if ([parent isKindOfClass:RCTSurfaceView.class]) {
            id<RCTSurfaceProtocol> surface = [(RCTSurfaceView *)parent surface];
            return [surface isKindOfClass:RCTFabricSurface.class] ? (RCTFabricSurface *)surface
                                                                  : nil;
        }
    }
    return nil;
}

std::shared_ptr<SurfaceDelivery> CaptureSurface(RCTReactNativeFactory *factory,
                                                UIView *nativeView) {
    if (![NSThread isMainThread] || ![factory isKindOfClass:OrotTypedSettingsReactFactory.class]) {
        return nullptr;
    }
    auto *host = factory.rootViewFactory.reactHost;
    auto *surface = CurrentSurface(nativeView);
    auto *window = nativeView.window;
    if (window == nil || host == nil || surface == nil ||
        !RCTSurfaceStageIsRunning(surface.stage) ||
        [host.surfacePresenter surfaceForRootTag:surface.rootTag] != surface) {
        return nullptr;
    }
    auto executor = host.surfacePresenter.runtimeExecutor;
    auto lifetime = [(OrotTypedSettingsReactFactory *)factory currentRuntimeForHost:host];
    if (!executor || !lifetime || !lifetime->current.load(std::memory_order_acquire)) {
        return nullptr;
    }
    auto delivery = std::make_shared<SurfaceDelivery>();
    delivery->view = nativeView;
    delivery->window = window;
    delivery->surface = surface;
    delivery->host = host;
    delivery->executor = std::move(executor);
    delivery->lifetime = std::move(lifetime);
    return delivery;
}

bool SameSurfaceOwner(const std::shared_ptr<SurfaceDelivery> &first,
                      const std::shared_ptr<SurfaceDelivery> &second) {
    if (![NSThread isMainThread] || !first || !second ||
        first->cancelled.load(std::memory_order_acquire) ||
        !first->lifetime->current.load(std::memory_order_acquire))
        return false;
    auto *view = first->view;
    auto *window = first->window;
    auto *surface = first->surface;
    auto *host = first->host;
    return view && window && surface && host && first->lifetime == second->lifetime &&
           view == second->view && window == second->window && surface == second->surface &&
           host == second->host;
}

void CancelSurfaceDelivery(const std::shared_ptr<SurfaceDelivery> &delivery) {
    if (delivery) {
        delivery->cancelled.store(true, std::memory_order_release);
    }
}

bool DeliverSurfaceOnce(const std::shared_ptr<SurfaceDelivery> &delivery,
                        std::function<void(Runtime &)> accept) {
    if (![NSThread isMainThread] || !delivery || !accept ||
        delivery->cancelled.load(std::memory_order_acquire)) {
        return false;
    }
    auto *view = delivery->view;
    auto *host = delivery->host;
    auto *surface = delivery->surface;
    auto *window = delivery->window;
    if (view == nil || host == nil || surface == nil || window == nil || view.window != window ||
        CurrentSurface(view) != surface || !RCTSurfaceStageIsRunning(surface.stage) ||
        [host.surfacePresenter surfaceForRootTag:surface.rootTag] != surface ||
        delivery->submitted.exchange(true, std::memory_order_acq_rel)) {
        return false;
    }
    delivery->executor([delivery, accept = std::move(accept)](Runtime &runtime) {
        const auto registration =
            std::static_pointer_cast<Registration>(runtime.getRuntimeData(kTypedSettingsRuntime));
        auto *surface = delivery->surface;
        auto *host = delivery->host;
        if (!CurrentRuntime(registration, delivery->lifetime, delivery->cancelled) ||
            surface == nil || host == nil || !RCTSurfaceStageIsRunning(surface.stage) ||
            [host.surfacePresenter surfaceForRootTag:surface.rootTag] != surface ||
            delivery->cancelled.load(std::memory_order_acquire)) {
            return;
        }
        accept(runtime);
    });
    return true;
}

} // namespace orot::typed_settings

#include "OrotTypedConversationReceiver.h"

RCTReactNativeFactory *
OrotMakeTypedSettingsReactFactory(id<RCTReactNativeFactoryDelegate> delegate) {
    return [[OrotTypedSettingsReactFactory alloc] initWithDelegate:delegate];
}
#endif
