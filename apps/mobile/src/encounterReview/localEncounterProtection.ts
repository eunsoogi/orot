import { NativeModules } from 'react-native';
import type { ConversationExecutionAdapter } from '../ragConversation/conversationExecutionLease';

const nativeGeneration = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/** Keep one native protection generation through the selected local review.
 * The stock watcher still retires on delivered lock or route events; a new
 * positive generation must never revive an operation that missed that event. */
export function bindLocalEncounterProtection(
  bridge: ConversationExecutionAdapter | null,
): ConversationExecutionAdapter | null {
  if (bridge?.bridgeAvailable !== true) return null;
  const confirm = bindLocalProtectedDataGeneration();
  return confirm ? { ...bridge, protectedDataAvailable: confirm } : null;
}

/** Bind the native protection witness without creating a Text execution adapter. */
export function bindLocalProtectedDataGeneration() {
  const owner = NativeModules.ConversationExecutionModule as
    { encounterProtectedDataGeneration?: () => Promise<unknown> } | undefined;
  if (typeof owner?.encounterProtectedDataGeneration !== 'function')
    return null;
  const read = owner.encounterProtectedDataGeneration.bind(owner);
  let generation: string | undefined;
  let retired = false;
  return async function confirmProtectedDataGeneration() {
    if (retired) return false;
    try {
      const sample = await read();
      if (
        NativeModules.ConversationExecutionModule === owner &&
        typeof sample === 'string' &&
        nativeGeneration.test(sample) &&
        (generation === undefined || generation === sample) &&
        !retired
      ) {
        generation = sample;
        return true;
      }
    } catch {
      // The missing or failed native witness cannot become a positive Boolean.
    }
    retired = true;
    return false;
  };
}

/** A native lock/unlock cycle can retire a settled display even when JS was suspended. */
export async function readVisitProtectionGeneration() {
  const bridge = NativeModules.ConversationExecutionModule as
    { encounterProtectedDataGeneration?: () => Promise<unknown> } | undefined;
  try {
    const value = await bridge?.encounterProtectedDataGeneration?.();
    return typeof value === 'string' && nativeGeneration.test(value)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}
