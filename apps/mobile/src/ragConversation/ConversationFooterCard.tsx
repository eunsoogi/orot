import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import { ReplyMessageContainer } from './ReplyMessageContainer';

/** Lets an opened notification find a card that is drawn below the transcript. */
export const ConversationFooterFocus = createContext<
  | {
      readonly focusId?: string;
      card(id: string, y: number | undefined): void;
    }
  | undefined
>(undefined);

/** Always reports its place, so a later focus needs no new layout and never
 * mounts the card again. */
export function ConversationFooterCard({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  const footer = useContext(ConversationFooterFocus);
  const report = useRef(footer?.card);
  report.current = footer?.card;
  useLayoutEffect(() => () => report.current?.(id, undefined), [id]);
  return (
    <ReplyMessageContainer
      focused={footer?.focusId === id}
      onLayout={() => {}}
      onFrame={y => report.current?.(id, y)}
    >
      {children}
    </ReplyMessageContainer>
  );
}
