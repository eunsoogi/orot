#pragma once

// Included only by the typed factory's ObjC++ implementation. Ordinary and
// simulator factories do not conform to the optional native result path.
extern "C" uint32_t OrotReactMainBundleResultABI(void);

@implementation OrotTypedSettingsReactFactory (OrotTypedGraphBundleObserver)

- (facebook::react::ReactInstance::PrepareMainBundleResult)host:(RCTHost *)host
                                   prepareMainBundleResultAtURL:(NSURL *)sourceURL {
#if defined(DEBUG) && DEBUG
    (void)host;
    (void)sourceURL;
    return {};
#else
    if (OrotReactMainBundleResultABI() != 1 ||
        !orot::typed_graph_bootstrap::IsOriginalMainURL(NSBundle.mainBundle, sourceURL))
        return {};
    __weak OrotTypedSettingsReactFactory *weakFactory = self;
    __weak RCTHost *weakHost = host;
    return [weakFactory, weakHost](
               const jsi::Buffer &buffer) -> facebook::react::ReactInstance::MainBundleResult {
        if (!weakFactory || !weakHost ||
            !orot::typed_graph_bootstrap::AuthenticatesOriginalMain(NSBundle.mainBundle, buffer))
            return {};
        return [weakFactory, weakHost](Runtime &runtime, const jsi::Value &value) {
            auto *factory = weakFactory;
            auto *host = weakHost;
            auto registration = std::static_pointer_cast<Registration>(
                runtime.getRuntimeData(kTypedSettingsRuntime));
            if (!factory || !host || !registration || registration->graphBootstrapConsumed ||
                [factory currentRuntimeForHost:host] != registration->lifetime ||
                !registration->lifetime->current.load(std::memory_order_acquire))
                return;
            registration->graphBootstrapConsumed = true;
            registration->graphCapsule =
                orot::typed_graph_bootstrap::ReadEvaluationResult(runtime, value);
            if (registration->graphCapsule)
                orot::typed_settings::InstallProductionComposerReceiver(runtime);
            registration->lifetime->selectedGraphReady.store(
                static_cast<bool>(registration->conversation), std::memory_order_release);
        };
    };
#endif
}

@end
