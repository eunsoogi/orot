import '../../../../test-support/mocks/conversationExecution';
import '../../../routes/overview/testSupport/mockContextualOpening';
import { AppState } from 'react-native';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';

jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalRecordRepository',
    'isCurrentLocalAgentMemoryDatabase',
  ),
);
// Jest cannot run these two lazy imports. They load the same production module.
jest.mock('../visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../../agent/visitQuestions/localContext'),
}));
jest.mock('../../../agent/visitQuestions/secureDatabaseLoader', () => ({
  loadSecureDatabaseModule: async () =>
    require('../../../storage/secureDatabase'),
}));
jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend: {
    prepare: async (_id: string, progress: (a: number, b: number) => void) =>
      progress(1, 1),
    cancel: () => {},
    // One equal unit vector for every text: the search finds all of them.
    embedBatch: async (texts: string[]) =>
      texts.map(() => Array.from({ length: 384 }, () => 1 / Math.sqrt(384))),
  },
}));

const priorState = AppState.currentState;
beforeEach(() => {
  installFingerprint();
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
});

type Saved = Awaited<ReturnType<typeof saveGeneratedVisitQuestions>>;

const glance = 'At a Glance';
const firstPeriods = (count: number) => [[1, 2, 3].slice(0, count)];
const distinctCount = (sources: readonly object[]) =>
  new Set(sources.map(source => JSON.stringify(source))).size;

/** Every question is stored with all of its sources, none of them twice, and a
 * new launch reads all of it. `cited` counts the periods of each question. */
function expectSavedWhole(
  { rows, restored }: Saved,
  earlier: number,
  cited: readonly number[],
) {
  const ordered = [...rows].sort((a, b) => a.position! - b.position!);
  expect(ordered.map(row => row.healthContextSources?.length)).toEqual(cited);
  for (const row of ordered) {
    const versions = row.generation!.sources;
    expect(row.generatedArtifactSources).toHaveLength(earlier);
    const count = (kind: string) =>
      versions.filter(source => source.sourceKind === kind).length;
    expect(count('personal_record')).toBe(row.healthContextSources!.length);
    expect(count('generated_artifact')).toBe(earlier);
    expect(distinctCount(versions)).toBe(versions.length);
  }
  if (restored.status !== 'ready') throw new Error(restored.status);
  expect(
    restored.questions.map(question => [
      question.questionText,
      question.citations.length,
      question.generatedArtifactContext?.length,
    ]),
  ).toEqual(ordered.map((row, i) => [row.questionText, cited[i], earlier]));
}

describe.each(visitSaveSurfaces)('%s', surface => {
  test.each(
    [3, 4, 5, 6, 8].flatMap(earlier =>
      [1, 2, 3].map(cited => ({ earlier, cited })),
    ),
  )(
    'saves an unedited question after $earlier earlier AI results were read, with $cited cited sources',
    async ({ earlier, cited }) => {
      const cites = firstPeriods(cited);
      const saved = await saveGeneratedVisitQuestions({
        ...{ surface, earlier, cites },
      });
      expectSavedWhole(saved, earlier, [cited]);
    },
  );

  test('saves three questions with one, one and two sources at once', async () => {
    const saved = await saveGeneratedVisitQuestions({
      ...{ surface, earlier: 5, cites: [[1], [2], [1, 3]] },
    });
    expectSavedWhole(saved, 5, [1, 1, 2]);
  });
});

test.each(visitModelKinds)('saves the same question from %s', async model => {
  const saved = await saveGeneratedVisitQuestions({
    ...{ surface: glance, model, earlier: 5, cites: firstPeriods(2) },
  });
  expectSavedWhole(saved, 5, [2]);
});

test('records an earlier AI result that two searches found once', async () => {
  const saved = await saveGeneratedVisitQuestions({
    ...{ surface: glance, earlier: 5, searches: 2, cites: firstPeriods(2) },
  });
  expectSavedWhole(saved, 5, [2]);
});

test('records an earlier AI result that was read and also cited once', async () => {
  const saved = await saveGeneratedVisitQuestions({
    ...{ surface: glance, earlier: 5, cites: [[1, 4, 5]] },
  });
  expectSavedWhole(saved, 5, [1]);
  // The two cited results come before the ones that were only read.
  const kinds = saved.rows[0]!.generation!.sources.map(row => row.sourceKind);
  expect(kinds).toEqual([
    'personal_record',
    ...Array.from({ length: 5 }, () => 'generated_artifact'),
  ]);
});

test('leaves a question saved before with repeated versions as it was', async () => {
  let before: unknown;
  const { rows } = await saveGeneratedVisitQuestions({
    ...{ surface: glance, earlier: 5, cites: firstPeriods(2) },
    async beforeCreate(f) {
      await f.save({ generationCaveats: [] });
      const [row] = await f.records.list('visit_question');
      const [source] = row!.generation!.sources;
      const generation = { ...row!.generation!, sources: [source!, source!] };
      await f.records.put('visit_question', { ...row!, generation });
      [before] = await f.records.list('visit_question');
    },
  });
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual(before);
});

test('still refuses a question whose cited record was deleted', async () => {
  const { rows } = await saveGeneratedVisitQuestions({
    ...{ surface: glance, earlier: 5, cites: firstPeriods(2) },
    beforeSave: f => f.records.delete('health_observation', f.observation.id),
  });
  expect(rows).toEqual([]);
});
