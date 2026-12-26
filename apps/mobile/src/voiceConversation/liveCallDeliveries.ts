import type { EvidenceReference, LiveToolCall } from '@orot/agent-runtime';
import { captureConversationSources } from '../aiFeatures/integration/captureConversationSources';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { readLiveCallCaptions } from './liveCallCaptions';
import { joinObservedCaptionLines } from './observedVoiceCaptions';

/** The results that each call of this app run received. `null`: one of them
 * has no record, so nothing says what the later words of the call came from. */
const given = new Map<string, string[] | null>();

/** The recorded deliveries of a call, for the save at its end. Undefined when
 * a result was given without a record. */
export const givenToCall = (callId: string): readonly string[] | undefined =>
  given.get(callId) === null ? undefined : [...(given.get(callId) ?? [])];

/** The first caption line that can hold a result given now. The voice model
 * may still be speaking, so its open line counts. An unknown position counts
 * as the start of the call. */
async function nextLine(callId: string) {
  const captions = await readLiveCallCaptions(callId);
  const last = captions?.lines.at(-1);
  if (!captions || !last) return 0;
  return last.role === 'user'
    ? last.order + 1
    : joinObservedCaptionLines(captions.lines).at(-1)!.order;
}

/** Record what one result was read from, before it leaves the app. A failure
 * never holds the result back: the call then counts as one without a known
 * origin, and no model reads its spoken answers later. */
export async function recordCallDelivery(input: {
  readonly call: LiveToolCall;
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  /** Only the items whose text is in the result. */
  readonly references: readonly EvidenceReference[];
  readonly signal: AbortSignal;
}) {
  const { call, data, registry, references, signal } = input;
  // An empty result gives the call nothing that could be closed later.
  if (!references.length) return { giving() {}, async settled() {} };
  let id: string | undefined;
  let handed = false;
  const storage = await data
    .openConversationArtifactStorage?.()
    .catch(() => undefined);
  try {
    const fromOrder = await nextLine(call.callId);
    const { sources } = await captureConversationSources(
      references,
      registry,
      signal,
    );
    id = await storage?.recordVoiceDelivery({
      markerId: `voice-end:${call.callId}`,
      key: call.challengeId,
      fromOrder,
      sources,
    });
  } catch {
    // `giving` marks the call, but only if the result is really handed over.
  }
  return {
    /** Call this right before the result is handed to the call. */
    giving() {
      handed = true;
      const known = given.get(call.callId);
      if (known === null) return;
      given.set(call.callId, id ? [...(known ?? []), id] : null);
    },
    /** Drop the record of a result that never left the app. */
    async settled() {
      if (!handed && id)
        await storage?.discardVoiceDelivery(id).catch(() => undefined);
    },
  };
}
