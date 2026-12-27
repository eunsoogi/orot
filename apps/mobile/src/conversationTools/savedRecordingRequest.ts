import { deviceLocalDateKey } from '@orot/domain';
import type { JsonObject } from '@orot/model-runtime';
import type { SavedRecordingWords } from '../healthEvidence/savedRecordingCatalog';

/** The model-facing input of the saved recording read. It carries only words
 * the user said, never a record ID. */
export const savedRecordingDescription =
  'Read the transcript of one saved recording the user names. Pass every detail the user said in the first call. saved_recording_candidate items mean several recordings matched and none was read: never choose one or call again; ask the user which one by title and time, and after the answer call with its title and recordedAt. An unavailable result means the recording is missing, deleted or has no transcript: say it is unavailable, not empty. Captions of this conversation or call are not saved recordings.';
export const savedRecordingInputSchema: JsonObject = {
  type: 'object',
  required: ['query'],
  properties: {
    query: {
      type: 'string',
      minLength: 1,
      maxLength: 1000,
      description: 'What to find in the transcript.',
    },
    title: {
      type: 'string',
      maxLength: 200,
      description: 'Title words the user said.',
    },
    recordedAt: {
      type: 'string',
      maxLength: 100,
      description:
        'today, yesterday, YYYY, YYYY-MM, YYYY-MM-DD or the recordedAt of a candidate, only as precise as the user said. Omit other relative dates.',
    },
    visit: {
      type: 'string',
      maxLength: 200,
      description: 'Clinic or visit reason the user said.',
    },
  },
  additionalProperties: false,
};
const recordedAtPattern =
  /^\d{4}(?:-\d{2}(?:-\d{2}(?:T\d{2}(?::\d{2}(?::\d{2})?)?)?)?)?$/u;
const limits = Object.freeze({
  query: 1000,
  title: 200,
  recordedAt: 100,
  visit: 200,
});
type SavedRecordingRequest = SavedRecordingWords & { readonly query: string };

export function parseSavedRecordingRequest(
  value: unknown,
): SavedRecordingRequest | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const words: Partial<Record<keyof typeof limits, string>> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(limits, key) || typeof item !== 'string') return;
    const name = key as keyof typeof limits;
    const text = item.trim();
    if (text.length > limits[name]) return;
    // Models often send an unused optional field as an empty string.
    if (text) words[name] = text;
  }
  return words.query ? { ...words, query: words.query } : undefined;
}

/** Turns the said time into a local time prefix. The voice model is told no
 * date, so the device resolves today and yesterday. Any other wording is
 * `unclear`: it must not narrow the search and must not be ignored either. */
export function localRecordedPrefix(said: string | undefined): {
  readonly recordedAt?: string;
  readonly unclear: boolean;
} {
  if (!said) return { unclear: false };
  if (said === 'today' || said === 'yesterday') {
    const day = new Date();
    if (said === 'yesterday') day.setDate(day.getDate() - 1);
    return {
      recordedAt: deviceLocalDateKey(day, { padYear: true }),
      unclear: false,
    };
  }
  return recordedAtPattern.test(said)
    ? { recordedAt: said, unclear: false }
    : { unclear: true };
}
