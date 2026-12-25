/** A reply that its provider ended at a size limit: `output` for the length of the
 * reply and `window` for a context window that filled while the reply was written. */
export interface CutReply {
  readonly cut: 'output' | 'window';
  /** The part that arrived. */
  readonly text: string;
}
export const isCut = (reply: unknown): reply is CutReply =>
  typeof reply === 'object' && reply !== null && 'cut' in reply;

let cuts = 0;
let kind: CutReply['cut'] = 'output';
let sent: { body: string; cut: boolean }[] = [];
let repeated: (() => void) | undefined;

/** Cut this many report replies in a row. Lookups before them stay complete. */
export function cutNextReports(
  count: number,
  at: CutReply['cut'] = 'output',
  /** Runs while the request after a cut reply waits for its answer. */
  onRepeat?: () => void,
) {
  cuts = count;
  repeated = onRepeat;
  kind = at;
  sent = [];
}

/** Every request since then, in order. */
export const sentRequests = () => sent;

/** The scripted reply, or its first half when this report has to be cut. */
export function orCut<T>(body: string, reply: T): T | CutReply {
  // Confirming that enough was read is a step before the report.
  const report =
    typeof reply === 'string' && !reply.includes('ready_to_finalize');
  const cut = report && cuts > 0;
  if (sent.at(-1)?.cut) repeated?.();
  sent.push({ body, cut });
  if (!cut) return reply;
  cuts -= 1;
  return { cut: kind, text: reply.slice(0, Math.ceil(reply.length / 2)) };
}
