import { waitFor, type render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import type { createConversationSessions } from '../conversationSessions';

/** A hidden request cannot project its late geometry into a replacement view. */
export async function verifyLatePatchAfterReplacement(input: {
  sessions: ReturnType<typeof createConversationSessions>;
  view: Awaited<ReturnType<typeof render>>;
  transcript: () => ReactElement;
  firstLayout: string;
  bySkeleton: (id: string) => unknown;
  emitPatch: () => void;
  layoutEvents: unknown[];
  run: Promise<unknown>;
  cancelResponse: jest.Mock;
}) {
  const { sessions, view, transcript, bySkeleton } = input;
  sessions.create();
  const replacement = sessions.getSnapshot().activeId;
  await view.rerender(transcript());
  expect(bySkeleton(input.firstLayout)).toBeNull();
  input.emitPatch();
  await waitFor(() => expect(input.layoutEvents).toHaveLength(2));
  await view.rerender(transcript());
  expect(sessions.getSnapshot().activeId).toBe(replacement);
  expect(bySkeleton('conversation-a2ui-skeleton-row')).toBeNull();
  expect(bySkeleton('conversation-a2ui-skeleton')).toBeNull();
  sessions.select(1);
  await view.rerender(transcript());
  expect(bySkeleton('conversation-a2ui-skeleton-row')).toBeNull();
  expect(bySkeleton('conversation-a2ui-skeleton')).toBeNull();
  sessions.cancel(1);
  await input.run;
  expect(input.cancelResponse).toHaveBeenCalledTimes(1);
}
