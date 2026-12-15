import type { LanguageModelRequest } from '@orot/model-runtime';
import { protectedEncounterPageWire } from '@orot/provider-openai';

/** The exact protected page that a native page owner proves and submits.
 * Encounter review compares and forwards it; only the adapter reads a request. */
export interface EncounterPageWire {
  readonly instruction: string;
  readonly transcript: string;
  readonly citations: string;
  readonly schema: string;
}

/** The page wire of one stock authorized page request, or nothing when the
 * request is not exactly one protected encounter page. */
export function encounterPageWire(
  request: LanguageModelRequest,
): EncounterPageWire | undefined {
  return protectedEncounterPageWire(request);
}
