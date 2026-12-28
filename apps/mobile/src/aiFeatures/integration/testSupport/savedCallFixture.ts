import type { PromptSession } from '../../../storage/testSupport/promptCheckpointSessions';
import type { ObservedVoiceCaptionLine } from '../../../voiceConversation/observedVoiceCaptions';

type Line = readonly [ObservedVoiceCaptionLine['role'], string];
/** Model input replaces a typed question with a reference to its message. */
type Entry = { question?: string; answer: string };

export const captionsOf = (
  callId: string,
  lines: readonly Line[],
  truncated?: true,
) => ({
  callId,
  status: 'observed_incomplete' as const,
  lines: lines.map(([role, text], index) => ({ order: index + 1, role, text })),
  ...(truncated ? { truncated } : {}),
});

/** Save one synthetic ended call through the production call-end writer. */
export function saveCall(
  target: PromptSession,
  callId: string,
  minute: number,
  lines?: readonly Line[],
  options: {
    sessionId?: string;
    truncated?: true;
    authorized?: boolean;
    /** What the call was given; `null` for a call of an earlier build. */
    deliveries?: readonly string[] | null;
  } = {},
) {
  return target.storage.writeTaskCard({
    sessionId: options.sessionId ?? target.session.id,
    sessionVersion: target.session.version,
    id: `voice-end:${callId}`,
    createdAt: `2026-12-01T00:${String(minute).padStart(2, '0')}:30.000Z`,
    expectedRevision: null,
    task: { kind: 'voice_end', durationSeconds: 60 },
    ...(lines
      ? {
          observedVoiceCaptions: captionsOf(callId, lines, options.truncated),
          captionWriteCurrent: () => options.authorized ?? true,
          ...(options.deliveries === null
            ? {}
            : { voiceDeliveries: options.deliveries ?? [] }),
        }
      : {}),
  });
}

const notice = 'Captions received during an earlier voice call';
export const isCallEntry = (entry: Entry) =>
  entry.question?.startsWith(notice) === true;

/** Read a call back from model input, joining the parts of a split line. */
export function spoken(entries: readonly Entry[]) {
  const lines: [string, string][] = [];
  for (const entry of entries.filter(isCallEntry))
    for (const raw of entry.answer.split('\n')) {
      const { speaker, text } = JSON.parse(raw);
      const last = lines.at(-1);
      if (last?.[0] === speaker) last![1] += text;
      else lines.push([speaker, text]);
    }
  return lines;
}

/** Over 40,000 characters of alternating speech from over 1,000 fragments. */
export function longCall(turns = 60) {
  const fragments = Array.from({ length: turns * 20 }, (_, index) => ({
    role:
      Math.floor(index / 20) % 2 ? ('assistant' as const) : ('user' as const),
    text: `조각 ${index} "합성 통화" 내용을 그대로 저장합니다. 공백  과 줄\n바꿈 `,
  }));
  const lines: [ObservedVoiceCaptionLine['role'], string][] = [];
  for (const { role, text } of fragments) {
    const last = lines.at(-1);
    if (last?.[0] === role) last[1] += text;
    else lines.push([role, text]);
  }
  return { fragments, lines };
}
