import { optionalConversationExecutionModule } from '../ragConversation/conversationExecutionNativeModule';
import type { ConversationExecutionAdapter } from '../ragConversation/conversationExecutionLease';
import { AppState } from 'react-native';

const nativeGeneration = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/** Keep one native protection generation through the selected local review.
 * The stock watcher still retires on delivered lock or route events; a new
 * positive generation must never revive an operation that missed that event. */
export function bindLocalEncounterProtection(
  bridge: ConversationExecutionAdapter | null,
  bind = bindLocalProtectedDataGeneration,
): ConversationExecutionAdapter | null {
  if (bridge?.bridgeAvailable !== true) return null;
  const confirm = bind();
  return confirm ? { ...bridge, protectedDataAvailable: confirm } : null;
}

/** Bind the native protection witness without creating a Text execution adapter. */
export const bindLocalProtectedDataGeneration = () => bindGeneration(false);

/** The same witness for a request that the person already sent. iOS names its
 * generation only in front, so behind the app the unlocked device is the proof.
 * In front, a missing generation is a refusal. A locked device and another
 * generation still end it for good. */
export const bindSentRequestProtection = () => bindGeneration(true);

function bindGeneration(sent: boolean) {
  const owner = optionalConversationExecutionModule();
  if (typeof owner?.encounterProtectedDataGeneration !== 'function')
    return null;
  const read = owner.encounterProtectedDataGeneration.bind(owner);
  let generation: string | undefined;
  let retired = false;
  return async function confirmProtectedDataGeneration(
    isCurrent: () => boolean = () => true,
  ) {
    if (retired || !isCurrent()) return false;
    try {
      const sample = await read();
      const inFront = AppState.currentState === 'active';
      if (!isCurrent()) return false;
      if (
        optionalConversationExecutionModule() === owner &&
        typeof sample === 'string' &&
        nativeGeneration.test(sample) &&
        (generation === undefined || generation === sample) &&
        !retired
      ) {
        generation = sample;
        return true;
      }
      if (
        sent &&
        !inFront &&
        sample === null &&
        (await owner.protectedDataAvailable()) === true &&
        !retired
      )
        return isCurrent();
    } catch {
      // The missing or failed native witness cannot become a positive Boolean.
    }
    if (!isCurrent()) return false;
    retired = true;
    return false;
  };
}
