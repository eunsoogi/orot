import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { screen, waitFor } from '@testing-library/react-native';
import { appTextSend, models, type Model } from '../testSupport/appTextSend';
import {
  input,
  notSent,
  pressSend,
  type,
  typed,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

const later = 'Synthetic later text';
let f: Awaited<ReturnType<typeof appTextSend>>;
afterEach(() => {
  f?.close();
  jest.restoreAllMocks();
});
const cases = (
  [
    ['external', 'on-device'],
    ['on-device', 'external'],
  ] as const
).flatMap(([from, to]) =>
  ([true, false] as const).flatMap(known =>
    (['', later] as const).map(more => ({ from, to, known, more })),
  ),
);

async function stable() {
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  await waitFor(() => expect(f.session().modelSelectionPending).toBeFalsy());
}
async function bothQuestions() {
  const result: Record<string, unknown>[] = [];
  for (const id of new Set([f.current, f.activeId()]))
    result.push(...(await f.stored(id)).conversation_requests);
  return result.filter(row => row.question === typed);
}
async function run(from: Model, to: Model, known: boolean, more: string) {
  f = await appTextSend(from, 'the model answers');
  const accepted: (boolean | undefined)[] = [];
  const started: boolean[] = [];
  const admittedModels: { providerId: string; modelId: string }[] = [];
  const invoke = f.send.getMockImplementation()!;
  // Observe (not replace) the actual existing request-admission and provider-start callbacks.
  f.send.mockImplementation((question, history, signal, observer) =>
    invoke(question, history, signal, {
      ...observer,
      ...(observer?.beforeModelRequest
        ? {
            beforeModelRequest() {
              const value = observer.beforeModelRequest!();
              accepted.push(value);
              if (value === true && observer.expectedConversationModel)
                admittedModels.push({
                  providerId: observer.expectedConversationModel.providerId,
                  modelId: observer.expectedConversationModel.modelId,
                });
              return value;
            },
          }
        : {}),
      ...(observer?.onProviderExecution
        ? {
            onProviderExecution(demand) {
              started.push(demand?.aborted === true);
              return observer.onProviderExecution!(demand);
            },
          }
        : {}),
    }),
  );
  await type();
  await pressSend();
  await waitFor(() => expect(f.arrived()).toBe(true));
  expect(f.requests).toEqual([from]);
  expect(accepted).toContain(true);
  expect(admittedModels.length).toBeGreaterThan(0);
  expect(
    admittedModels.every(
      model =>
        model.providerId === models[from].id &&
        model.modelId === models[from].modelId,
    ),
  ).toBe(true);
  const originalId = jest.mocked(f.storage.startRequest).mock.calls[0]?.[0].id;
  expect(originalId).toBeTruthy();
  const actualProviderWitness = {
    accepted: [...accepted],
    started: [...started],
    admittedModels: [...admittedModels],
  };
  if (more) await type(more);
  f.save(to);
  if (known) await f.synchronize();
  await f.release();
  if (!known) {
    await stable();
    await f.synchronize();
  }
  await waitFor(() => expect(f.activeId()).not.toBe(f.current));
  await stable();
  const draft = String(input().props.value);
  const notice = screen.queryByText(notSent) !== null;
  const before = await bothQuestions();
  const original = before.find(row => row.id === originalId);
  expect(original?.question).toBe(typed);
  // Only press Send without editing if the app actually presented the original as a retry draft.
  if (draft === typed) {
    await pressSend();
    await waitFor(() => expect(f.requests).toEqual([from, to]));
    expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
    await stable();
  }
  const after = await bothQuestions();
  console.log(
    'HANDED_TYPED ' +
      JSON.stringify({
        from,
        to,
        known,
        more,
        actualProviderWitness,
        draft,
        notice,
        old: original && { id: original.id, status: original.status },
        after: after.map(row => ({ id: row.id, status: row.status })),
        requests: f.requests,
      }),
  );
  // No claim that absent start callback means no request: explicit accepted true and mock entry both proved handoff above.
  // The previously stored request is never erased by this observation or deliberate second press.
  expect(after.find(row => row.id === originalId)).toEqual(original);
  expect(original?.status).toBe(known ? 'interrupted' : 'completed');
  expect(draft).toBe(more);
  expect(notice).toBe(false);
  expect(f.requests).toEqual([from]);
  expect(after).toHaveLength(1);
}

test.each(cases)(
  'observes a proven provider handoff: $from → $to known=$known later="$more"',
  async ({ from, to, known, more }) => run(from, to, known, more),
);
