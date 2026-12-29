import {
  createManualHistoryRepository,
  readMeal,
  updateMeal,
} from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../../aiFeatures/integration/retainedSourceError';
import { createRetainedVisitTurnFixture } from '../../aiFeatures/integration/testSupport/visitConversationParityFixture';
import type { SavedGeneratedConversationSource } from '../../diseaseHypotheses/savedSummaries';
import { assertRetainedEvidenceCurrent } from '../retainedEvidenceFreshness';

type Fixture = Awaited<ReturnType<typeof createRetainedVisitTurnFixture>>;

/** The check that a report or a saved web result runs when it cites the answer. */
async function citeAnswer(fx: Fixture) {
  const revision = fingerprint((await fx.storage.read(fx.turnId))!);
  const source: SavedGeneratedConversationSource = {
    kind: 'generated_conversation',
    id: fx.turnId,
    revision,
    reference: {
      sourceKind: 'generated_artifact',
      sourceId: fx.turnId,
      sourceRevision: revision,
      evidenceId: fx.turnId,
      evidenceRevision: revision,
      locator: { kind: 'generated_artifact', type: 'conversation_turn' },
      effectiveTime: null,
      reviewState: 'unreviewed',
    },
  };
  const { archive } = fx.f;
  return () =>
    archive.transaction(tx =>
      assertRetainedEvidenceCurrent(
        tx,
        [source],
        createManualHistoryRepository(archive),
        false,
      ),
    );
}

const changes: Record<'meal' | 'photo', (fx: Fixture) => Promise<unknown>> = {
  async meal({ f }) {
    // Without the trigger that closes the answer, the check itself must notice.
    await f.archive.execute(
      'DROP TRIGGER conversation_source_changed_visit_meal_record',
    );
    const { meal } = (await readMeal(f.archive, 'lunch-1'))!;
    const [item] = meal.menuItems;
    await updateMeal(f.archive, {
      ...meal,
      menuItems: [{ ...item!, name: '바뀐 메뉴' }],
    });
  },
  photo: ({ f }) => f.remove('1'),
};

test.each(['meal', 'photo'] as const)(
  'a result may cite a Visit Questions answer until its %s changes',
  async kind => {
    const fx = await createRetainedVisitTurnFixture(kind);
    try {
      const check = await citeAnswer(fx);
      await expect(check()).resolves.toBeUndefined();
      await changes[kind](fx);
      await expect(check()).rejects.toThrow(RetainedSourceInvalidError);
    } finally {
      fx.f.close();
    }
  },
);
