import { isCanonicalNativePublicMedicalResult } from '@orot/agent-runtime';
import {
  adaptMountedNativeLiteraturePress,
  type MountedNativeLiteratureSessionHandle,
} from '../../ragConversation/mountedNativeLiteraturePress';
import {
  createSceneNativeLiteratureEntry,
  type SceneNativeLiteratureDependencies,
} from './sceneNativeLiteratureEntry';

/**
 * Typed single-realm build entry only. The signed linker must supply this from
 * the app's actual protected service owner in the same module graph; it must
 * not bundle a second settingsConsentAuthority or pass app mount callbacks.
 * No runtime JS setter/factory is published by the native loader.
 */
export function linkSignedTypedGraphCapsule(
  owner: SceneNativeLiteratureDependencies,
) {
  const run = createSceneNativeLiteratureEntry(owner);
  return Object.freeze({
    abi: 'orot-typed-graph-capsule-v1',
    runSelected(
      native: MountedNativeLiteratureSessionHandle,
      signal: AbortSignal,
    ) {
      return run(adaptMountedNativeLiteraturePress(native), signal);
    },
    // Shares the exact module instance reachable from run -> ragRunner. Do not
    // independently import a second built copy of @orot/agent-runtime.
    verifyCanonicalOffer: isCanonicalNativePublicMedicalResult,
  });
}
