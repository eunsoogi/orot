import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  appTextSend,
  stages,
  type Model,
  type Stage,
} from '../testSupport/appTextSend';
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

let f: Awaited<ReturnType<typeof appTextSend>>;
afterEach(() => {
  f?.close();
  jest.restoreAllMocks();
});

type Row = Record<string, unknown>;
const requests = async (id: number): Promise<Row[]> =>
  (await f.stored(id)).conversation_requests;
const answers = async (id: number): Promise<Row[]> =>
  (await f.stored(id)).conversation_artifacts;
const oldId = () => jest.mocked(f.storage.startRequest).mock.calls[0]?.[0].id;
const target = (rows: readonly Row[], text = typed) =>
  rows.filter(row => row.question === text);
async function both(read: (id: number) => Promise<Row[]>) {
  const result = [];
  for (const id of new Set([f.current, f.activeId()]))
    result.push(...(await read(id)));
  return result;
}
async function stable() {
  await waitFor(() => expect(f.session().busy).toBeFalsy());
  await waitFor(() => expect(f.session().modelSelectionPending).toBeFalsy());
}
async function start(from: Model, stage?: Stage) {
  f = await appTextSend(from, stage);
  const prior = {
    requests: await requests(f.current),
    answers: await answers(f.current),
  };
  await type();
  await pressSend();
  if (stage) {
    await waitFor(() => expect(f.arrived()).toBe(true));
    expect(input().props.value).toBe('');
  }
  return prior;
}
async function resend(to: Model, previousCalls: readonly Model[] = []) {
  await pressSend();
  await waitFor(() => expect(f.requests).toEqual([...previousCalls, to]));
  expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
  await stable();
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
}
async function preserved(prior: { requests: Row[]; answers: Row[] }) {
  const currentRequests = await requests(f.current);
  const currentAnswers = await answers(f.current);
  for (const row of prior.requests)
    expect(currentRequests.find(r => r.id === row.id)).toEqual(row);
  for (const row of prior.answers)
    expect(currentAnswers.find(r => r.id === row.id)).toEqual(row);
}

const directions = [
  ['external', 'on-device'],
  ['on-device', 'external'],
] as const;
const returnedCases = (stage: Stage, settings: boolean) =>
  directions.flatMap(([from, to]) =>
    [true, false].map(known => ({ stage, from, to, known, settings })),
  );
const cases = [
  ...stages.flatMap(stage => returnedCases(stage, false)),
  ...(['external', 'account'] as const).map(from => ({
    stage: 'consent is checked' as const,
    from,
    to: 'on-device' as const,
    known: true,
    settings: false,
  })),
  ...returnedCases('device data is read', true),
];

test.each(cases)(
  'a returned typed request is represented once after resending: $stage $from → $to screen=$known settings=$settings',
  async ({ stage, from, to, known, settings }) => {
    const prior = await start(from, stage);
    expect(f.requests).toEqual([]);
    if (settings) {
      await f.openSettings();
      f.save(to);
      if (known) await f.release();
      await f.closeSettings();
      await f.release();
    } else {
      f.save(to);
      if (known) await f.synchronize();
      await f.release();
    }
    await waitFor(() => expect(f.activeId()).not.toBe(f.current));
    await stable();
    expect(f.requests).toEqual([]);
    expect(input().props.value).toBe(typed);
    expect(screen.getAllByText(notSent)).toHaveLength(1);
    expect(f.draftsElsewhere()).toEqual([]);
    const id = oldId();
    expect(id).toBeTruthy();
    const beforeRetry = (await requests(f.current)).find(row => row.id === id);
    await resend(to);
    const allRequests = await both(requests);
    const allAnswers = await both(answers);
    const afterRetry = allRequests.find(row => row.id === id);
    const copies = target(allRequests);
    console.log(
      'RETURNED_TYPED ' +
        JSON.stringify({
          stage,
          from,
          to,
          known,
          settings,
          old: beforeRetry && {
            id: beforeRetry.id,
            status: beforeRetry.status,
            question: beforeRetry.question,
          },
          oldAfter: afterRetry && {
            id: afterRetry.id,
            status: afterRetry.status,
            question: afterRetry.question,
          },
          copies: copies.map(row => ({ id: row.id, status: row.status })),
          answerCount: allAnswers.filter(row =>
            copies.some(copy => copy.id === row.id),
          ).length,
          modelCalls: f.requests,
        }),
    );
    // The replacement request has its own exact durable identity and exactly one answer.
    const sent = copies.filter(row => row.status === 'completed');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.id).not.toBe(id);
    expect(allAnswers.filter(row => row.id === sent[0]!.id)).toHaveLength(1);
    expect(
      allAnswers.find(row => row.id === sent[0]!.id)?.result_json,
    ).toContain('Synthetic model answer');
    await preserved(prior);
    // An old empty cancelled receipt is allowed. A second durable submitted question is not.
    expect(copies).toEqual(sent);
    expect(afterRetry?.question === typed).toBe(false);
  },
);

test.each(directions)(
  'an actual handed-off question is kept, and not put back: %s → %s',
  async (from, to) => {
    const prior = await start(from, 'the model answers');
    expect(f.requests).toEqual([from]);
    const id = oldId();
    expect(id).toBeTruthy();
    f.save(to);
    await f.synchronize();
    await f.release();
    await waitFor(() => expect(f.activeId()).not.toBe(f.current));
    await stable();
    expect(input().props.value).toBe('');
    expect(screen.queryByText(notSent)).toBeNull();
    const original = (await requests(f.current)).find(row => row.id === id);
    expect(original).toMatchObject({ question: typed, status: 'interrupted' });
    // The person explicitly chooses to ask identical words again. No text-based deduplication.
    await type();
    await resend(to, [from]);
    const found = target(await both(requests));
    expect(found).toHaveLength(2);
    expect(found.find(row => row.id === id)).toEqual(original);
    expect(found.filter(row => row.status === 'completed')).toHaveLength(1);
    await preserved(prior);
  },
);

test('a genuine user Stop preserves its exact interrupted request and remains quiet', async () => {
  const prior = await start('external', 'device data is read');
  const id = oldId();
  expect(id).toBeTruthy();
  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
  await f.release();
  await stable();
  expect(f.requests).toEqual([]);
  expect(screen.queryByText(notSent)).toBeNull();
  expect(input().props.value).toBe(typed);
  const old = (await requests(f.current)).find(row => row.id === id);
  expect(old).toMatchObject({ question: typed, status: 'interrupted' });
  await preserved(prior);
});

test('the person can submit exactly the same words after a completed answer', async () => {
  const prior = await start('external');
  expect(await screen.findByText(/Synthetic model answer/u)).toBeTruthy();
  await stable();
  const first = target(await requests(f.current));
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ status: 'completed' });
  const original = (await answers(f.current)).find(
    row => row.id === first[0]!.id,
  );
  expect(original).toBeTruthy();
  f.save('on-device');
  await f.synchronize();
  await waitFor(() => expect(f.activeId()).not.toBe(f.current));
  await stable();
  expect(input().props.value).toBe('');
  expect(screen.queryByText(notSent)).toBeNull();
  await type();
  await resend('on-device', ['external']);
  const found = target(await both(requests));
  expect(found).toHaveLength(2);
  expect(found.every(row => row.status === 'completed')).toBe(true);
  expect(new Set(found.map(row => row.id)).size).toBe(2);
  expect(
    (await answers(f.current)).find(row => row.id === first[0]!.id),
  ).toEqual(original);
  await preserved(prior);
});
