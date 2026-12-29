import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createConversationListeners } from '../../ragConversation/conversationListeners';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewModelRecheck } from './overviewModelRecheck';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';

type Kind = 'visit-questions' | 'daily-report' | 'possibilities';
type Press = { readonly subject: string | undefined };

/** Like a creation that has started, a held press belongs to the conversation
 * and not to the screen that took it: a screen that is left and drawn again,
 * or another screen of the same widget, shows it and can finish it. */
function createPresses() {
  const held = new Map<Kind, Press>();
  const { subscribe, emit } = createConversationListeners();
  return {
    subscribe,
    read: (kind: Kind) => held.get(kind),
    any: () => held.size > 0,
    hold(kind: Kind, press: Press) {
      if (held.has(kind)) return;
      held.set(kind, press);
      emit();
    },
    /** Only the first caller ends a press, so it runs at most once. */
    take(kind: Kind, press: Press) {
      if (held.get(kind) !== press) return false;
      held.delete(kind);
      emit();
      return true;
    },
  };
}
const owners = new WeakMap<
  ConversationSessions,
  ReturnType<typeof createPresses>
>();

/** Whether a press of any widget waits for this conversation. */
export function holdsCreatePress(store: ConversationSessions) {
  return Boolean(owners.get(store)?.any());
}

/** Accept one press of a create action while the conversation is starting, and
 * run it once when the action can run. A known reason ends the wait without a
 * creation, and `fail` ends it after the shared At a Glance time-out, so the
 * busy look never stays. While the screen or the app is left, nothing starts,
 * ends or counts toward the time-out; the return continues the wait. */
export function useHeldCreatePress(input: {
  readonly store: ConversationSessions;
  readonly kind: Kind;
  /** What the press asked for, such as the appointment or the day. */
  readonly subject: string | undefined;
  /** The screen is open in the foreground and can start work. */
  readonly present: boolean;
  readonly ready: boolean;
  readonly blocked: boolean;
  readonly start: () => void;
  readonly fail: () => void;
}) {
  const { store, kind, subject, present, ready, blocked } = input;
  let presses = owners.get(store);
  if (!presses) owners.set(store, (presses = createPresses()));
  const { subscribe, read, hold, take } = presses;
  // The caller's `blocked` depends on it, and a press waits for its answer.
  const recheck = overviewModelRecheck(store);
  const rechecking = useSyncExternalStore(recheck.subscribe, recheck.read);
  const press = useSyncExternalStore(subscribe, () => read(kind));
  const live = useRef(input);
  live.current = input;
  const over = press !== undefined && (blocked || press.subject !== subject);
  useEffect(() => {
    if (!press || !present) return;
    if (over || (ready && !rechecking)) {
      if (take(kind, press) && !over) live.current.start();
      return;
    }
    const limit = setTimeout(() => {
      if (take(kind, press)) live.current.fail();
    }, overviewLoadingTiming.timeout);
    return () => clearTimeout(limit);
  }, [kind, over, present, press, ready, rechecking, take]);
  return {
    held: press !== undefined && !over,
    hold: () => hold(kind, { subject }),
  };
}
