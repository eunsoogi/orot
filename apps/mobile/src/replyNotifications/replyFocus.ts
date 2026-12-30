import { useRef, useSyncExternalStore } from 'react';

type Request = {
  /** Absent for a stored entry of the joined history. Whichever conversation is
   * shown reaches that entry, and its durable id is unique. */
  readonly sessionId?: number;
  readonly messageId: string;
  /** The message of the person, above the answer with that ID. */
  readonly question?: boolean;
};
const shownIn = (request: Request, sessionId: number) =>
  request.sessionId === undefined || request.sessionId === sessionId;
type Target = Request & { readonly generation: number };
export type ReplyFocusHandle = {
  readonly generation: number;
  readonly messageId: string;
  readonly question?: boolean;
  canReveal(): boolean;
  /** False while the shown conversation can still be replaced. Older pages load
   * meanwhile, but the target is not used up. */
  settled?(): boolean;
  complete(): boolean;
};
let target: Target | null = null;
let nextGeneration = 0;
const listeners = new Set<() => void>();

/** A focus request contains identities only and is consumed after the target is laid out. */
export const replyFocus = {
  get: () => target,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  set(value: Request) {
    target = { ...value, generation: ++nextGeneration };
    listeners.forEach(listener => listener());
  },
  clear(value: Target) {
    if (target !== value) return;
    target = null;
    listeners.forEach(listener => listener());
  },
};

export function useReplyFocusForSession(
  sessionId: number,
  isEntryCurrent?: () => boolean,
  settled?: () => boolean,
): ReplyFocusHandle | undefined {
  const current = useSyncExternalStore(replyFocus.subscribe, replyFocus.get);
  const live = useRef({ sessionId, isEntryCurrent });
  live.current = { sessionId, isEntryCurrent };
  const canReveal = () =>
    !!current &&
    replyFocus.get() === current &&
    shownIn(current, live.current.sessionId) &&
    live.current.isEntryCurrent?.() === true;
  return current && shownIn(current, sessionId)
    ? {
        generation: current.generation,
        messageId: current.messageId,
        question: current.question,
        canReveal,
        settled,
        complete: () => {
          if (!canReveal()) return false;
          replyFocus.clear(current);
          return true;
        },
      }
    : undefined;
}
