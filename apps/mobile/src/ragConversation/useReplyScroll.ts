import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createElement, useCallback, useEffect, useMemo, useRef } from 'react';
import type { ComponentRef, ReactNode, RefObject } from 'react';
import { ConversationFooterFocus } from './ConversationFooterCard';
import type { ScrollView } from 'react-native';
import type { ReplyFocusHandle } from '../replyNotifications/replyFocus';

/** Layout offsets are relative to different parents; combine them before scrolling the real transcript. */
export function useReplyScroll(input: {
  history: RefObject<ComponentRef<typeof ScrollView> | null>;
  focus?: ReplyFocusHandle;
  followsBottom: RefObject<boolean>;
  expectedOffset: RefObject<number | null>;
}) {
  const state = useRef<{
    generation?: number;
    container?: number;
    message?: number;
    done?: boolean;
  }>({});
  const cards = useRef(new Map<string, number>());
  const generation = input.focus?.generation;
  if (state.current.generation !== generation)
    state.current = {
      generation,
      container: state.current.container,
    };
  const reveal = useCallback(() => {
    const current = state.current;
    if (!input.focus) return;
    // A card below the transcript reports its place in the scroll content.
    const place =
      current.container === undefined || current.message === undefined
        ? cards.current.get(input.focus.messageId)
        : current.container + current.message;
    if (
      current.generation !== generation ||
      current.done ||
      place === undefined ||
      !input.history.current ||
      !input.focus.canReveal() ||
      input.focus.settled?.() === false
    )
      return;
    const y = Math.max(0, place);
    current.done = true;
    input.followsBottom.current = false;
    input.expectedOffset.current = y;
    input.history.current.scrollTo({ y, animated: false });
    input.focus.complete();
  }, [
    generation,
    input.focus,
    input.history,
    input.followsBottom,
    input.expectedOffset,
  ]);
  useEffect(() => {
    if (!input.focus) return;
    // Route authority can become current in a commit after the foreground event.
    reveal();
    // Layout may have arrived while the app was inactive; recheck live ownership on resume.
    const subscription = subscribeToAppStateChanges(value => {
      if (value === 'active') reveal();
    });
    return () => subscription.remove();
  }, [reveal, input.focus]);
  const card = useCallback(
    (id: string, y: number | undefined) => {
      if (y === undefined) cards.current.delete(id);
      else cards.current.set(id, y);
      reveal();
    },
    [reveal],
  );
  const focusId = input.focus?.messageId;
  const cardFocus = useMemo(() => ({ focusId, card }), [focusId, card]);
  return {
    /** The cards below the transcript are not rows of it. */
    footer: (cardsBelow: ReactNode) =>
      createElement(
        ConversationFooterFocus.Provider,
        { value: cardFocus },
        cardsBelow,
      ),
    container(y: number) {
      if (state.current.generation !== generation) return;
      state.current.container = y;
      reveal();
    },
    message(y: number) {
      if (state.current.generation !== generation) return;
      state.current.message = y;
      reveal();
    },
  };
}
