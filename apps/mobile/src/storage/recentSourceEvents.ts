import { createSignal } from './createSignal';

/** Listeners learn only that a write was committed, never which source. */
const sources = createSignal();
const transcripts = createSignal();

export const subscribeRecentSourceSaved = sources.subscribe;
/** Signal only successful persisted imports/audio links, without exposing source identities. */
export const notifyRecentSourceSaved = sources.notify;

/** A finished transcript adds readable content to a recording that is already
 * listed. It is not a new source, so source lists must not reload for it. */
export const subscribeTranscriptSaved = transcripts.subscribe;
export const notifyTranscriptSaved = transcripts.notify;
