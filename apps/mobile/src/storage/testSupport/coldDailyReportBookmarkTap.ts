import type { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { createElement } from 'react';
import {
  GeneratedReportBookmark,
  GeneratedReportBookmarkContext,
} from '../../ragConversation/GeneratedReportBookmark';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as nativeExecution from '../../ragConversation/conversationExecutionNative';
import type { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { ConversationArtifact } from '../conversationArtifactTypes';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
type Native = NonNullable<
  ReturnType<typeof nativeExecution.conversationExecutionNative>
>;
type Event = Parameters<Parameters<Native['subscribe']>[0]>[0];

export async function exerciseColdDailyReportBookmarkTap(
  conversations: Storage,
  historical: ConversationArtifact,
  bookmark: jest.SpyInstance<
    ReturnType<Storage['bookmarkDailyReport']>,
    Parameters<Storage['bookmarkDailyReport']>
  >,
) {
  const nativeListeners = new Set<(event: Event) => void>();
  const protection = jest.fn().mockResolvedValue(false);
  const native = jest
    .spyOn(nativeExecution, 'conversationExecutionNative')
    .mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: protection,
      subscribe(listener: (event: Event) => void) {
        nativeListeners.add(listener);
        return () => {
          nativeListeners.delete(listener);
        };
      },
    } as unknown as Native);
  try {
    // A lock notification around the explicit tap does not cancel it, and
    // no app-side protection witness is asked.
    for (const listener of [...nativeListeners])
      listener({ kind: 'protectedData', available: false });
    await fireEvent.press(
      await screen.findByTestId('conversation-bookmark-daily-report'),
    );
    await waitFor(() => expect(bookmark).toHaveBeenCalledTimes(1));
    expect(bookmark).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: historical.id,
        displayedReport: {
          runId: historical.dailyReport!.runId,
          revision: historical.dailyReport!.revision,
          identityKey: historical.dailyReport!.identity.key,
        },
      }),
    );
    expect(typeof bookmark.mock.calls[0]?.[0].confirmArchivedProtection).toBe(
      'function',
    );
    await expect(bookmark.mock.results[0]?.value).resolves.toBe(true);
    expect(protection).not.toHaveBeenCalled();
  } finally {
    native.mockRestore();
  }
}

/** Isolate the archived tap adapter from the real, intentionally action-free transcript. */
export function isolatedColdDailyBookmark(
  sessionId: number,
  historical: ConversationArtifact,
) {
  return createElement(
    GeneratedReportBookmarkContext.Provider,
    { value: { sessionId } },
    createElement(GeneratedReportBookmark, {
      message: {
        id: -2,
        role: 'assistant',
        content: historical.answer,
        retainedTurnId: historical.id,
        savedHistoryDisplayOnly: true,
        dailyReport: historical.dailyReport,
      },
    }),
  );
}

/** Both existing composer routes run from the real visible cold report and active lease. */
export function expectColdDailyReportOwner(
  store: ReturnType<typeof useConversationSessions>,
  sessionId: string,
) {
  const { sessions, activeId } = store.getSnapshot();
  const active = sessions.find(row => row.id === activeId);
  expect({
    lease: store.savedReportLease(activeId),
    archive: active?.savedHistoryDisplay?.map(
      x => x.row.kind === 'answer' && Boolean(x.row.dailyReport),
    ),
    live: active?.messages.map(x => [
      x.role,
      Boolean(x.dailyReport),
      Boolean(x.retainedTurnId),
    ]),
  }).toMatchObject({
    lease: { id: sessionId, version: 0 },
    archive: [true],
  });
}
