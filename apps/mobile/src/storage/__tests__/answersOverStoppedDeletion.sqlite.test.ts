import '../../../test-support/mocks/localAndMemoryStorage';
import { pairRows } from '../../../test-support/pairRows';
import { closedAnswerData } from '../../aiFeatures/integration/testSupport/closedAnswerRoutes';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { recordChanges } from '../testSupport/questionsOverDeletedRecord';
import { readCarriedTurn } from '../carriedSummaryTurns';
import { readClosedToModelUse } from '../closedToModelUse';
import { assertHistoricalDialogueParentsCurrent } from '../conversationHistoricalDialogue';
import { resultsClosedToMemory } from '../resultsClosedToMemory';
import {
  answersOverSource,
  builtOnNames,
  deletionStateNames,
  sourceKinds,
} from '../testSupport/answersOverDeletedSource';
import { places, storedRows, turnAt } from '../testSupport/closedAnswers';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const { signal } = new AbortController();
type Fixture = Awaited<ReturnType<typeof answersOverSource>>;

/** The answers that each use still accepts. */
async function uses(f: Fixture) {
  const data = {
    ...closedAnswerData(f),
    loadStaleArtifacts: async () => [],
  } as AiFeatureLocalData;
  const tool = await data.conversationArtifactDiscovery!(
    new LocalEvidenceReferenceRegistry(),
  );
  const parent = (id: string) => [
    { id, createdAt: turnAt(places.indexOf(id as 'far') + 1) },
  ];
  const accepted = async (accepts: (id: string) => Promise<unknown>) => {
    const ids: string[] = [];
    for (const id of places)
      if (await accepts(id).catch(() => false)) ids.push(id);
    return ids;
  };
  const closed = await readClosedToModelUse(f.db, places);
  const toMemory = await resultsClosedToMemory(f.db);
  const window = (await f.storage.readProtectedPromptHistoryWindow(
    ...(['selected', 0, places, signal] as const),
  ))!;
  const session = await f.storage.readEligiblePromptSession(
    ...(['selected', 0, signal] as const),
  );
  return {
    history: window.turns.map(({ id }) => id),
    'whole session': session!.map(({ id }) => id),
    'basis of a new answer': await accepted(id =>
      f.storage.protectedPromptHistoryIsCurrent(
        ...(['selected', 0, parent(id), signal] as const),
      ),
    ),
    'tool read': await accepted(id => tool.readForModel!(id, signal)),
    'tool search': (
      await tool.search({ query: '', limit: 20, signal, forModel: true })
    ).items
      .map(({ id }) => id)
      .reverse(),
    'carried summary': await accepted(id => readCarriedTurn(f.db, id)),
    'open to models': places.filter(id => !closed.has(id)),
    memory: await accepted(
      async id => !(await toMemory('generated_conversation', [id])).has(id),
    ),
    // Not the same list in every case: a save does not ask every reason again.
    saved: await accepted(async id => {
      await f.db.transaction(tx =>
        assertHistoricalDialogueParentsCurrent(tx, 'selected', parent(id)),
      );
      return true;
    }),
    'told on the screen': {
      quietly: window.quietlyClosed.map(({ id }) => id).sort(),
      older: window.hasOlderShownTurns,
    },
    shown: await f.storage.readSessionPresentationMany('selected', 0, places),
  };
}

const forms = {
  'an ordinary answer': {},
  'an answer with a saved report': { entryIntent: 'possibilities' as const },
};
const cases = pairRows(
  sourceKinds.flatMap(kind => builtOnNames.map(on => [on, kind] as const)),
  Object.keys(forms) as (keyof typeof forms)[],
).map(([row, form]) => [form, ...row] as const);

test.each(cases)(
  '%s built on %s of a deleted %s is closed from the first step on',
  async (form, on, kind) => {
    const seen = [];
    for (const state of deletionStateNames) {
      const f = await answersOverSource(kind, on, forms[form]);
      try {
        for (const [use, ids] of Object.entries(await uses(f)))
          if (use !== 'shown' && Array.isArray(ids))
            expect([use, ids]).toEqual([use, places]);
        await f.deletion(state);
        const stored = await storedRows(f.db);
        seen.push(await uses(f));
        // Nothing is deleted or written by reading.
        expect(await storedRows(f.db)).toBe(stored);
      } finally {
        f.close();
      }
    }
    const [stopped, second, finished] = seen;
    for (const [use, ids] of Object.entries(finished!))
      if (!['shown', 'saved', 'told on the screen'].includes(use))
        expect([use, ids]).toEqual([use, ['far']]);
    expect(stopped).toEqual(finished);
    expect(second).toEqual(finished);
  },
);

test('a mark for a record of another kind with the same ID closes nothing', async () => {
  const f = await answersOverSource('recording', 'a record made from it');
  try {
    const before = await uses(f);
    await recordChanges['another kind marked']({
      database: f.db,
      repository: f.repository,
    } as never);
    expect(await uses(f)).toEqual(before);
  } finally {
    f.close();
  }
});
