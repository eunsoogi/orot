import { createVisitTestRegistry } from '../testSupport/visitConversationParityFixture';
import { runRetainedVisitPeriodTurn } from '../testSupport/visitConversationPeriodTurnFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { restoreHistoryToolTurns } from '../restoreHistoryToolTurns';

describe('Visit conversation tool-turn restoration on session reopen', () => {
  let dateSpy: jest.SpyInstance | undefined;
  beforeEach(() => {
    dateSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  });
  afterEach(() => {
    dateSpy?.mockRestore();
  });

  test.each([
    ['overview', 'meal'],
    ['overview', 'photo'],
    ['conversation', 'meal'],
    ['conversation', 'photo'],
  ] as const)(
    'reopens saved %s Visit Questions session citing a %s via local-conversation-period without crashing',
    async (surface, kind) => {
      const run = await runRetainedVisitPeriodTurn(surface, kind, 'reopen');
      try {
        expect(run.session.error).toBeFalsy();
        const persisted = await run.fx.f.archive.execute(
          'SELECT DISTINCT session_id FROM conversation_tool_events',
        );
        expect(persisted.rows).toHaveLength(1);
        const persistedSessionId = String(persisted.rows[0]!.session_id);
        const storedTurns =
          await run.fx.storage.readToolTurns(persistedSessionId);
        expect(storedTurns).toHaveLength(1);

        // Reopen into a fresh registry, verifying opaque alias binding without TypeError.
        const { registry: reopenedRegistry } = createVisitTestRegistry(
          run.fx.data,
        );
        const restored = await restoreHistoryToolTurns(
          storedTurns,
          reopenedRegistry,
          run.fx.data,
          new AbortController().signal,
          persistedSessionId,
          run.fx.storage,
        );
        expect(restored.unavailable).toHaveLength(0);
        expect(restored.items).toHaveLength(1);
        const restoredSource = restored.items[0]!.toolEvents[0]!.sources[0]!;
        expect(restoredSource.sourceKind).toBe('personal_record');
        expect(restoredSource.sourceId).not.toContain('meal_record:');
        expect(restoredSource.sourceId).not.toContain('conversation_photo:');
        const alias = reopenedRegistry.toolReferences.find(restoredSource);
        expect(alias).toBeTruthy();
        expect(
          await reopenedRegistry.readSource(
            alias!,
            new AbortController().signal,
          ),
        ).toMatchObject({ status: 'available' });
      } finally {
        run.cleanup();
      }
    },
  );
});
