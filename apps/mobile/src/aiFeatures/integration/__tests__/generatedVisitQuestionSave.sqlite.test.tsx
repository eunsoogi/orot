import '../../../../test-support/mocks/conversationExecution';
import '../../../routes/overview/testSupport/mockContextualOpening';
import { AppState } from 'react-native';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { saveGeneratedVisitQuestion } from '../testSupport/visitQuestionSaveScene';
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

type Saved = Awaited<ReturnType<typeof saveGeneratedVisitQuestion>>;

/** The question is stored with every source, and a new launch reads all of it. */
function expectSavedWhole(
  { rows, restored }: Saved,
  earlier: number,
  cited: number,
) {
  expect(rows).toHaveLength(1);
  const [row] = rows;
  const topics = ['sleep', 'measurements', 'symptoms'].slice(0, cited);
  expect(row!.healthContextSources?.map(source => source.scope.topic)).toEqual(
    topics,
  );
  expect(row!.generatedArtifactSources).toHaveLength(earlier);
  const versions = row!.generation!.sources;
  expect(versions.map(source => source.sourceKind)).toEqual([
    ...topics.map(() => 'personal_record'),
    ...Array.from({ length: earlier }, () => 'generated_artifact'),
  ]);
  expect(new Set(versions.map(source => JSON.stringify(source))).size).toBe(
    cited + earlier,
  );
  expect(restored).toMatchObject({
    status: 'ready',
    questions: [{ questionText: row!.questionText }],
  });
  if (restored.status !== 'ready') return;
  expect(restored.questions[0]!.citations).toHaveLength(cited);
  expect(restored.questions[0]!.generatedArtifactContext).toHaveLength(earlier);
}

describe.each(visitSaveSurfaces)('%s', surface => {
  test.each(
    [3, 4, 5, 6, 8].flatMap(earlier =>
      [1, 2, 3].map(cited => ({ earlier, cited })),
    ),
  )(
    'saves an unedited question after $earlier earlier AI results were read, with $cited cited sources',
    async ({ earlier, cited }) => {
      const saved = await saveGeneratedVisitQuestion({
        ...{ surface, earlier, cited },
      });
      expectSavedWhole(saved, earlier, cited);
    },
  );
});

test.each(visitModelKinds)('saves the same question from %s', async model => {
  const saved = await saveGeneratedVisitQuestion({
    ...{ surface: 'At a Glance', model, earlier: 5, cited: 2 },
  });
  expectSavedWhole(saved, 5, 2);
});

test('records an earlier AI result that two searches found once', async () => {
  const saved = await saveGeneratedVisitQuestion({
    ...{ surface: 'At a Glance', earlier: 5, searches: 2, cited: 2 },
  });
  expectSavedWhole(saved, 5, 2);
});

test('still refuses a question whose cited record was deleted', async () => {
  const { rows } = await saveGeneratedVisitQuestion({
    ...{ surface: 'At a Glance', earlier: 5, cited: 2 },
    beforeSave: f => f.records.delete('health_observation', f.observation.id),
  });
  expect(rows).toEqual([]);
});
