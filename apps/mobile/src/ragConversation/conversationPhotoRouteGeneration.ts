import { useLayoutEffect } from 'react';
import { NativeModules } from 'react-native';
import type { NavigationController } from '../navigation/navigationController';
import { chatGPTCredentialMutation } from '../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../storage/settingsConsentAuthority';

interface PhotoRouteGenerationBridge {
  readonly capturePhotoRouteGeneration?: () => unknown;
  readonly retirePhotoRouteGeneration?: () => unknown;
}

function bridge(): PhotoRouteGenerationBridge | undefined {
  return NativeModules.ConversationExecutionModule as
    PhotoRouteGenerationBridge | undefined;
}

/** The bridge returns a generation input, not a native mount or read grant. */
export function capturePhotoRouteGeneration(): string | undefined {
  const native = bridge();
  if (
    !native?.capturePhotoRouteGeneration ||
    !native.retirePhotoRouteGeneration
  )
    return undefined;
  const value = native.capturePhotoRouteGeneration();
  return typeof value === 'string' &&
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)
    ? value
    : undefined;
}

/** This must run before publishing a new logical tab/session owner. */
export function retirePhotoRouteGeneration(): void {
  bridge()?.retirePhotoRouteGeneration?.();
}

/** The real native stack can cover the composer independently of tab intent.
 * Observe the controller's synchronous publication, before React commits it. */
export function usePhotoRootNavigation<Name extends string>(
  controller: NavigationController<Name>,
) {
  useLayoutEffect(() => {
    // Retire photo admission before the model, credential, or consent writer
    // yields, including replacement with an identical-looking account.
    const retire = () => {
      NativeModules.OwnedColdPhotoDisplayModule?.retirePhotoRetentionAuthorization?.();
    };
    const stop = [
      chatGPTCredentialMutation.subscribe(retire),
      providerSelectionStore.subscribeChanges(retire),
      settingsConsentAuthority('conversation').subscribe(retire),
    ];
    return () => stop.forEach(unsubscribe => unsubscribe());
  }, []);
  useLayoutEffect(() => {
    const active = () => {
      const { currentRoute, isTransitioning } = controller.getSnapshot();
      if (currentRoute.name === 'root' && !isTransitioning)
        return currentRoute.key;
      // History has an independent attachment and may be covered by another stack entry.
      if (currentRoute.name === 'conversation-history') return currentRoute.key;
      return undefined;
    };
    let current = active();
    return controller.subscribe(() => {
      const next = active();
      if (next === current) return;
      current = next;
      retirePhotoRouteGeneration();
    });
  }, [controller]);
}
