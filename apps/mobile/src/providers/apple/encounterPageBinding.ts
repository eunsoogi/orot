import type { LanguageModelRequest } from '@orot/model-runtime';
import type { AppleTranscriptReceipt } from '../../encounterReview/appleTranscriptRevisionLease';

// The stock Apple provider preserves request object identity during handoff.
// Keep the permit out of the prompt and consume it only in the local bridge.
const pages = new WeakMap<
  LanguageModelRequest,
  { receipt: AppleTranscriptReceipt; index: number } | null
>();

export function bindAppleEncounterPage(
  request: LanguageModelRequest,
  receipt: AppleTranscriptReceipt,
  index: number,
) {
  pages.set(request, { receipt, index });
}

export function takeAppleEncounterPage(request: LanguageModelRequest) {
  const page = pages.get(request);
  if (page) pages.set(request, null);
  return page;
}
