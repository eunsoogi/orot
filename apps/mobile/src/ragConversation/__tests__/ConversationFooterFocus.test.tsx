import { act, renderHook } from '@testing-library/react-native';
import { createRef, type ComponentRef } from 'react';
import type { ScrollView } from 'react-native';
import {
  replyFocus,
  useReplyFocusForSession,
} from '../../replyNotifications/replyFocus';
import { useConversationTranscriptWindow } from '../useConversationTranscriptWindow';
import { useReplyScroll } from '../useReplyScroll';

afterEach(() => {
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});
const refs = () => ({
  history: createRef<never>(),
  followsBottom: { current: true },
  expectedOffset: { current: null as number | null },
});

test.each([
  { place: 'below the transcript', footerCardIds: ['card'], reads: 0 },
  { place: 'not drawn yet', footerCardIds: ['other'], reads: 1 },
])(
  'an opened card that is $place reads $reads older pages',
  async ({ footerCardIds, reads }) => {
    const loadOlder = jest.fn(() => new Promise<void>(() => {}));
    const shared = refs();
    await renderHook(() =>
      useConversationTranscriptWindow({
        ...shared,
        messages: [],
        sessionId: 7,
        focusId: 'card',
        footerCardIds,
        hasMore: true,
        loadOlder,
        geometry: { current: null },
      }),
    );
    expect(loadOlder).toHaveBeenCalledTimes(reads);
  },
);

test('a card that is no longer drawn has no place to scroll to', async () => {
  const scrollTo = jest.fn();
  const shared = {
    ...refs(),
    history: {
      current: { scrollTo } as unknown as ComponentRef<typeof ScrollView>,
    },
  };
  const { result } = await renderHook(() =>
    useReplyScroll({
      ...shared,
      focus: useReplyFocusForSession(7, () => true),
    }),
  );
  const place = (y: number | undefined) =>
    act(() => result.current.footer(null).props.value?.card('card', y));
  await place(120);
  await place(undefined);
  await act(() => replyFocus.set({ messageId: 'card' }));
  expect(scrollTo).not.toHaveBeenCalled();
  expect(replyFocus.get()?.messageId).toBe('card');
  // Drawn again, it is reached at its new place.
  await place(300);
  expect(scrollTo).toHaveBeenCalledWith({ y: 300, animated: false });
  expect(replyFocus.get()).toBeNull();
});
