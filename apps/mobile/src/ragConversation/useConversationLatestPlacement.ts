import { useEffect, useRef } from 'react';
import { followConversationLatest } from './followConversationLatest';

type Input = Omit<
  Parameters<typeof followConversationLatest>[0],
  'contentHeight'
> & {
  readonly canApplyGeometry: () => boolean;
  readonly initialOnly: boolean;
  readonly sessionId?: number;
  readonly reading: {
    readonly pending: boolean;
    readonly readyToFollow: boolean;
  };
  readonly userScrolling: { current: boolean };
};

/** Read-only History permits the normal initial latest position once. A saved
 * anchor or reader gesture outranks it; later bubble reflow is not intent. */
export function useConversationLatestPlacement(input: Input) {
  const initial = useRef({
    sessionId: input.sessionId,
    spent: false,
    height: undefined as number | undefined,
  });
  if (initial.current.sessionId !== input.sessionId)
    initial.current = {
      sessionId: input.sessionId,
      spent: false,
      height: undefined,
    };
  const entry = initial.current;
  const followLatest = (contentHeight?: number) => {
    if (!input.canApplyGeometry()) return;
    if (input.initialOnly) {
      if (initial.current !== entry) return;
      if (contentHeight !== undefined) entry.height = contentHeight;
      if (!input.followsBottom.current || input.userScrolling.current)
        entry.spent = true;
      if (
        entry.spent ||
        !input.hasMessages ||
        input.focused ||
        input.reading.pending
      )
        return;
      if (
        input.viewportHeight.current <= 0 ||
        (input.compact
          ? input.messageEnd.current === null
          : entry.height === undefined)
      )
        return;
      entry.spent = true;
      contentHeight = entry.height;
    }
    if (input.reading.pending || input.userScrolling.current) return;
    followConversationLatest({ ...input, contentHeight });
  };
  const wasRestoringPosition = useRef(input.reading.pending);
  useEffect(() => {
    if (wasRestoringPosition.current && input.reading.readyToFollow)
      followLatest();
    wasRestoringPosition.current = input.reading.pending;
  });
  return {
    followLatest,
    cancelInitialPlacement: () => {
      if (initial.current === entry) entry.spent = true;
    },
  };
}
