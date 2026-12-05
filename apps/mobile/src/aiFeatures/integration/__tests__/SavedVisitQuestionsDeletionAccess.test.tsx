import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import { useSavedVisitQuestionsRead } from '../useSavedVisitQuestionsRead';
import type {
  RestoredVisitQuestion,
  SavedVisitQuestionsLoadState,
} from '../savedVisitQuestionTypes';

jest.mock('../../../ragConversation/conversationExecutionNative');
jest.mock('../../../storage/visitQuestionRemovalLog', () => {
  const listeners = new Set<Function>();
  return {
    subscribeVisitQuestionRemovals(listener: Function) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emitRemovals(removed: unknown) {
      for (const listener of [...listeners]) listener(removed);
    },
  };
});
const { emitRemovals } = jest.requireMock(
  '../../../storage/visitQuestionRemovalLog',
) as { emitRemovals: (ids?: ReadonlySet<string>) => void };

const question = (id: string) =>
  ({
    identity: { id, expectedRevision: `${id}-r1` },
    questionText: 'Synthetic question',
    rationale: 'Synthetic rationale',
    priority: 'medium',
    position: 0,
    citations: [],
  }) as unknown as RestoredVisitQuestion;

const saved = (notice: string) =>
  ({
    status: 'ready',
    appointmentId: 'A',
    questions: [question('q-shown')],
    caveats: [],
    restorationNotice: notice,
  }) satisfies SavedVisitQuestionsLoadState;

async function showSaved() {
  const first = saved('first');
  const read = jest
    .fn<Promise<SavedVisitQuestionsLoadState>, [string]>()
    .mockResolvedValueOnce(first)
    .mockImplementation(async () => saved('fresh'));
  const hook = await renderHook(() => useSavedVisitQuestionsRead('A', read));
  await waitFor(() => expect(hook.result.current.savedQuestions).toBe(first));
  return { hook, read, first };
}

test('a HealthKit commit that removes unrelated rows keeps the shown saved questions', async () => {
  const { hook, read, first } = await showSaved();
  // A sync that deletes or edits health rows announces them by ID; none of
  // them removed a shown question row, so the saved list stays as saved.
  await act(async () => {
    notifyLocalSourceDeleted('healthkit', new Set(['synthetic-health-row']));
    emitRemovals(new Set());
  });
  expect(hook.result.current.savedQuestions).toBe(first);
  expect(read).toHaveBeenCalledTimes(1);
});

test('a commit that removes a shown question reads the list again without an error', async () => {
  const { hook, read } = await showSaved();
  await act(async () => {
    notifyLocalSourceDeleted('healthkit', new Set(['synthetic-health-row']));
    emitRemovals(new Set(['q-shown']));
  });
  await waitFor(() =>
    expect(hook.result.current.savedQuestions).toMatchObject({
      status: 'ready',
      restorationNotice: 'fresh',
    }),
  );
  expect(read).toHaveBeenCalledTimes(2);
});

test.each([
  ['an unknown deletion', () => notifyLocalSourceDeleted('local')],
  ['lost removal tracking', () => emitRemovals(undefined)],
])('%s reads the list again without an error', async (_name, notify) => {
  const { hook, read } = await showSaved();
  await act(async () => notify());
  await waitFor(() =>
    expect(hook.result.current.savedQuestions).toMatchObject({
      status: 'ready',
      restorationNotice: 'fresh',
    }),
  );
  expect(read).toHaveBeenCalledTimes(2);
});
