import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { useSavedVisitQuestionsRead } from '../useSavedVisitQuestionsRead';
import type { SavedVisitQuestionsLoadState } from '../savedVisitQuestionTypes';

jest.mock('../../../ragConversation/conversationExecutionNative');

test.each([
  'same visit',
  'other visit',
  'deleted',
  'locked',
  'replaced DB',
] as const)(
  'a pending refresh keeps only the same valid saved visit: %s',
  async scenario => {
    let lock = () => {};
    jest.mocked(conversationExecutionNative).mockReturnValue({
      subscribe: listener => {
        lock = () => listener({ kind: 'protectedData', available: false });
        return () => {};
      },
    } as NonNullable<ReturnType<typeof conversationExecutionNative>>);
    let ownsA = true;
    const first = {
      status: 'ready',
      appointmentId: 'A',
      questions: [],
      caveats: [],
      restorationNotice: 'original',
      presentationOwnerCurrent: () => ownsA,
    } satisfies SavedVisitQuestionsLoadState;
    const next = { ...first, restorationNotice: 'new' };
    let finish!: (result: SavedVisitQuestionsLoadState) => void;
    const read = jest
      .fn<Promise<SavedVisitQuestionsLoadState>, [string]>()
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          }),
      )
      .mockImplementation(async appointmentId => ({ ...next, appointmentId }));
    const hook = await renderHook(
      (id: string) => useSavedVisitQuestionsRead(id, read),
      { initialProps: 'A' },
    );
    await waitFor(() => expect(hook.result.current.savedQuestions).toBe(first));
    await act(() => hook.result.current.retrySavedQuestions());
    expect(hook.result.current.savedQuestions).toBe(first);
    if (scenario === 'other visit') await hook.rerender('B');
    await act(() => {
      if (scenario === 'deleted') notifyLocalSourceDeleted('local');
      if (scenario === 'locked') lock();
      if (scenario === 'replaced DB') ownsA = false;
      finish(next);
    });
    // A lock notification is not a gate: the pending refresh still lands.
    if (scenario === 'same visit' || scenario === 'locked')
      expect(hook.result.current.savedQuestions).toBe(next);
    else if (scenario === 'other visit')
      expect(hook.result.current.savedQuestions).toMatchObject({
        appointmentId: 'B',
      });
    // A deletion that names no rows reads the list again, without an error.
    else if (scenario === 'deleted')
      await waitFor(() =>
        expect(hook.result.current.savedQuestions).toMatchObject({
          status: 'ready',
          appointmentId: 'A',
          restorationNotice: 'new',
        }),
      );
    else expect(hook.result.current.savedQuestions.status).toBe('error');
  },
);

test('A → B → A requires a fresh A result after either visit is left', async () => {
  const first = {
    status: 'ready',
    appointmentId: 'A',
    questions: [],
    caveats: [],
    restorationNotice: 'old A',
  } satisfies SavedVisitQuestionsLoadState;
  const finishes: Array<(result: SavedVisitQuestionsLoadState) => void> = [];
  const read = jest
    .fn<Promise<SavedVisitQuestionsLoadState>, [string]>()
    .mockResolvedValueOnce(first)
    .mockImplementation(
      () =>
        new Promise(resolve => {
          finishes.push(resolve);
        }),
    );
  const hook = await renderHook(
    (id: string) => useSavedVisitQuestionsRead(id, read),
    {
      initialProps: 'A',
    },
  );
  await waitFor(() => expect(hook.result.current.savedQuestions).toBe(first));
  await hook.rerender('B');
  await hook.rerender('A');
  expect(hook.result.current.savedQuestions.status).toBe('loading');
  await act(() => finishes[0]!({ ...first, appointmentId: 'B' }));
  expect(hook.result.current.savedQuestions.status).toBe('loading');
  const fresh = { ...first, restorationNotice: 'new A' };
  await act(() => finishes[1]!(fresh));
  expect(hook.result.current.savedQuestions).toBe(fresh);
});
