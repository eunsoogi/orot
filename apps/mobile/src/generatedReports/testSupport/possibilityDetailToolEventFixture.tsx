import { generatedReportCopy } from '../text';
import {
  syntheticTurn,
  startedToolEvent,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { act, render, screen } from '@testing-library/react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';

type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
type Event = Parameters<Parameters<Native['subscribe']>[0]>[0];

/** Opens a saved Possibilities report in the production Records detail, records
 * a tool event from another Conversation, and checks the body stays without a
 * reread; then checks a real source deletion removes it. */
export async function expectPossibilityDetailThroughToolEvents(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  saved: ConversationArtifact,
  syntheticSourceId: string,
  visibleBody: string,
) {
  const now = () => '2026-10-05T00:00:01.000Z';
  const legacy = {
    ...saved,
    id: 'legacy-identical-narrative',
    createdAt: now(),
    possibilityOriginal: undefined,
  };
  await storage.startRequest({
    id: legacy.id,
    sessionId: legacy.sessionId,
    sessionVersion: 0,
    question: legacy.question,
    createdAt: legacy.createdAt,
  });
  await storage.append(legacy);

  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  const native = jest.mocked(conversationExecutionNative);
  const probe = jest.fn().mockResolvedValue(true);
  const listeners = new Set<(event: Event) => void>();
  native.mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: probe,
    subscribe(listener: (event: Event) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as unknown as Native);

  await storage.createSession(
    syntheticTurn.sessionId,
    await storage.currentGeneration(),
  );
  const reader = await openGeneratedReportReader();
  const catalog = await reader.list();
  const row = catalog.find(item => item.key === `conversation:${saved.id}`);
  const old = catalog.find(item => item.key === `conversation:${legacy.id}`);
  if (!row || !old) throw new Error('Selected catalog rows are missing.');
  expect(JSON.stringify(catalog)).not.toContain(visibleBody);

  const historical = await render(
    <GeneratedReportDetailDestination row={old} active />,
  );
  try {
    expect(await screen.findByText(visibleBody)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
  } finally {
    await historical.unmount();
  }

  const opens = jest.mocked(openLocalAgentMemoryDatabase);
  const view = await render(
    <GeneratedReportDetailDestination row={row} active />,
  );
  try {
    // The first body comes from the real store read; no app-side probe gates it.
    expect(await screen.findByText(visibleBody)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId('generated-report-bookmark-original'),
    ).toBeNull();
    const settled = opens.mock.calls.length;
    await act(async () => {
      await storage.appendToolEvent({
        ...syntheticTurn,
        event: startedToolEvent,
      });
      const { rows } = await database.execute(
        'SELECT COUNT(*) AS n FROM conversation_tool_events WHERE session_id = ? AND call_id=?',
        [syntheticTurn.sessionId, startedToolEvent.callId],
      );
      expect(Number(rows[0].n)).toBe(1);
      const persisted = await database.execute(
        'SELECT id FROM conversation_artifacts WHERE id=?',
        [saved.id],
      );
      expect(persisted.rows.map(r => r.id)).toEqual([saved.id]);
    });
    expect({
      body: !!screen.queryByText(visibleBody),
      unavailable: !!screen.queryByText(generatedReportCopy.unavailable),
      reads: opens.mock.calls.length - settled,
    }).toEqual({ body: true, unavailable: false, reads: 0 });
    await act(() => {
      for (const available of [false, true])
        for (const listener of [...listeners])
          listener({ kind: 'protectedData', available });
    });
    // A lock notification alone keeps the displayed body and reads nothing.
    expect(screen.getByText(visibleBody)).toBeTruthy();
    expect(opens.mock.calls.length).toBe(settled);
    expect(probe).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
  }

  // #3142: deleting a row that only falls inside the cited period keeps the
  // saved original; the next read still shows it without a probe.
  expect(
    await createRecordRepository(database).delete(
      'health_observation',
      syntheticSourceId,
    ),
  ).toBe(true);
  const afterDelete = await render(
    <GeneratedReportDetailDestination row={row} active />,
  );
  try {
    expect(await screen.findByText(visibleBody)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
  } finally {
    await afterDelete.unmount();
  }
}
