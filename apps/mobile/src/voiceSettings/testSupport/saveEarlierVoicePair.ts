import { initialPreferences } from '../liveVoicePreferences';
import { reviewLiveResponsesAggregate } from '../reviewLiveResponsesAggregate';
import type { OpenAiVoicePair } from '../reviewOpenAiVoicePair';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';

/** Stores the pair of an earlier version of the app, whose consent did not cover the tools
 * of a call. The app no longer asks for this one, but it must still read it. */
export async function saveEarlierVoicePair(pair: OpenAiVoicePair) {
  const { signal } = new AbortController();
  const current = () => true;
  const reviewedAggregate = await reviewLiveResponsesAggregate({
    backend: pair.backendModel,
    signal,
    current,
    confirm: async () => true,
  });
  if (!reviewedAggregate) throw new Error('Expected the earlier consent');
  const presented = await saveReviewedOpenAiVoicePair({
    pair,
    reviewedAggregate,
    preferences: initialPreferences,
    signal,
    current,
  });
  expect(presented()).toBe(true);
}
