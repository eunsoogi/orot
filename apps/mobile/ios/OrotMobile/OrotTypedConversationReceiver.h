// Included by the private typed-device factory. No standalone registration.
namespace orot::typed_settings {
#include "OrotTypedGraphPublication.h"
#include "OrotTypedComposerWorkerOperation.h"

std::shared_ptr<SelectedGraphPublication>
BindCanonicalGraphPublication(Runtime &runtime, const std::shared_ptr<SurfaceDelivery> &origin,
                              orot::litert::PublicLiteratureWorker worker,
                              orot::litert::PublicLiteratureNativePending pending, std::string run,
                              std::string operation, std::string callLabel) {
    auto record = RuntimeRegistration(runtime);
    if (!origin || !worker || !pending.receiver || !pending.generation || !pending.call ||
        !record || !record->conversation || !record->publication.expired() ||
        !CurrentRuntime(record, origin->lifetime, origin->cancelled))
        return {};
    auto bound = std::make_shared<SelectedGraphPublication>(
        runtime, origin, std::move(worker), std::move(pending), std::move(run),
        std::move(operation), std::move(callLabel));
    record->publication = bound;
    return bound;
}

bool StageCanonicalGraphResult(const std::shared_ptr<SelectedGraphPublication> &bound,
                               Runtime &runtime, const jsi::Object &offer) noexcept {
    return bound && bound->StageCanonicalResult(runtime, offer);
}

bool ConfirmCanonicalGraphReplay(const std::shared_ptr<SelectedGraphPublication> &bound,
                                 Runtime &runtime,
                                 orot::litert::PublicLiteratureWorkerOutcome outcome) {
    return bound && bound->ConfirmVerifiedReplay(runtime, outcome);
}
bool InstallTypedConversationReceiver(Runtime &runtime, ConversationReceiver receiver) {
    auto record = RuntimeRegistration(runtime);
    if (!record || record->conversation || !receiver)
        return false;
    record->conversation = std::move(receiver);
    return true;
}

bool SurfaceDeliveryCurrent(const std::shared_ptr<SurfaceDelivery> &delivery) {
    return delivery && delivery->lifetime->current.load(std::memory_order_acquire) &&
           !delivery->cancelled.load(std::memory_order_acquire);
}

std::shared_ptr<SurfaceDelivery> ConnectTypedComposer(RCTReactNativeFactory *factory, UIView *peer,
                                                      ComposerGlassActionView *action,
                                                      BOOL (^current)(void),
                                                      void (^connected)(BOOL)) {
    auto origin = CaptureSurface(factory, peer);
    if (!origin || !action || !current) {
        connected(NO);
        return nullptr;
    }
    const NSInteger exactTag = peer.tag;
    __weak RCTReactNativeFactory *weakFactory = factory;
    __weak UIView *weakPeer = peer;
    __weak ComposerGlassActionView *weakAction = action;
    const bool scheduled = DeliverSurfaceOnce(origin, [origin, weakFactory, weakPeer, weakAction,
                                                       current, connected,
                                                       exactTag](Runtime &runtime) {
        auto record = RuntimeRegistration(runtime);
        auto client = record ? record->conversationClient : nullptr;
        if (!record || !record->conversation || !client || client->tag != exactTag ||
            client->receive.expired() || !client->live.load(std::memory_order_acquire)) {
            dispatch_async(dispatch_get_main_queue(), ^{
              connected(NO);
            });
            return;
        }
        // The registration owns this delivery even while the native peer
        // stays mounted. Unregister or a replacement must retire it before
        // a previously queued UIKit callback can bind the old receiver.
        if (client->disconnect)
            client->disconnect();
        client->disconnect = [weak = std::weak_ptr<SurfaceDelivery>(origin)] {
            if (auto held = weak.lock())
                CancelSurfaceDelivery(held);
        };
        dispatch_async(dispatch_get_main_queue(), ^{
          auto *owner = weakFactory;
          auto *view = weakPeer;
          auto *buttonHost = weakAction;
          if (!current() || !view || !buttonHost || !client->live.load(std::memory_order_acquire) ||
              !SameSurfaceOwner(origin, CaptureSurface(owner, view))) {
              connected(NO);
              return;
          }
          const bool bound = BindTypedConversationSubmit(
              owner, buttonHost, origin,
              [origin, client](Runtime &rt, OrotComposerTypedNativeSubmission *submission,
                               std::string draft) {
                  auto live = RuntimeRegistration(rt);
                  auto mounted = client->receive.lock();
                  if (submission && !draft.empty() && live &&
                      CurrentRuntime(live, origin->lifetime, origin->cancelled) &&
                      live->conversation && live->conversationClient == client &&
                      client->live.load(std::memory_order_acquire) && mounted) {
                      // The operation and callback originate from the same private native
                      // press.
                      auto operation = std::make_shared<TypedComposerWorkerOperation>(
                          origin, submission, std::move(draft));
                      try {
                          live->conversation(rt, operation, mounted->callback());
                      } catch (...) {
                          // A failed mounted callback cannot leave an owned turn alive.
                          operation->Retire();
                      }
                  } else if (submission) {
                      dispatch_async(dispatch_get_main_queue(), ^{
                        [submission retire];
                      });
                  }
              });
          connected(bound);
        });
    });
    if (!scheduled) {
        connected(NO);
        return nullptr;
    }
    return origin;
}
#include "OrotTypedProductionComposerSession.h"
} // namespace orot::typed_settings

BOOL OrotTypedGraphCanSelect(RCTReactNativeFactory *factory, UIView *view) {
    const auto delivery = orot::typed_settings::CaptureSurface(factory, view);
    return delivery && delivery->lifetime->selectedGraphReady.load(std::memory_order_acquire) &&
           delivery->lifetime->current.load(std::memory_order_acquire);
}
