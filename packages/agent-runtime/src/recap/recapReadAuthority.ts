import {
  currentRecapQuestions,
  recapSourceState,
  RecapInputSchema,
  type RecapInput,
} from '@orot/domain';
import { observeUntilAbort } from '../multiAgent/modelCall';
import type { RecapExtractionOptions } from './extract';

/** Each authoritative read can retire an original question, never re-admit
 * deleted/reworded text or replace a corrected transcript in an active chunk. */
export function recapReadAuthority(options: RecapExtractionOptions, input: RecapInput) {
  const { signal } = options;
  let eligible = input.questions;
  const current = async () => {
    if (!options.readCurrentInput) {
      const observed = await observeUntilAbort(
        Promise.resolve().then(() => options.isCurrent(input)),
        signal,
      );
      return observed.kind === 'value' && observed.value;
    }
    const observed = await observeUntilAbort(options.readCurrentInput(), signal);
    if (observed.kind !== 'value' || !observed.value) return false;
    const snapshot = RecapInputSchema.safeParse(observed.value);
    if (!snapshot.success || recapSourceState(input, snapshot.data) !== 'current') return false;
    eligible = currentRecapQuestions(eligible, snapshot.data.questions);
    return true;
  };
  return {
    current,
    get questions() {
      return eligible;
    },
  };
}
