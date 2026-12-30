import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { save as saveSource } from '../../memory/testSupport/syntheticSources';
import type { ProposedConversationChange } from '../../memory/conversationChangeText';
import {
  conversationChangeFixture,
  save,
} from '../testSupport/conversationChangeFixture';

let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => f.close());

const asks = (
  action: 'change' | 'forget',
  target: ProposedConversationChange['target'],
  fixed?: ProposedConversationChange['fixed'],
): ProposedConversationChange => ({
  item: 'record',
  action,
  target,
  ...(action === 'change' && { text: '새 이름', from: '새 이름' }),
  ...(fixed && { fixed }),
});
const evidence = (id: string) => ({
  words: '',
  evidence: { ids: [id], content: 'Synthetic excerpt.' },
});
const stored = async () => {
  const records = createRecordRepository(f.database);
  return JSON.stringify([
    await records.list('source_record'),
    await records.list('evidence_span'),
    await records.list('transcript_segment'),
    await records.list('health_observation'),
  ]);
};

describe.each([
  ['recording', '그 녹음 지워 줘.', '녹음 제목을 새 이름으로 고쳐 줘.'],
  ['document', '이 문서 삭제해 줘.', '문서 제목을 새 이름으로 고쳐 줘.'],
] as const)('a %s', (kind, removal, correction) => {
  test.each([
    ['names the kind', (id: string) => [asks('forget', { words: id }, kind)]],
    ['names what it looked up', (id: string) => [asks('forget', evidence(id))]],
    ['proposes nothing', () => []],
  ])('stays, and its line opens it, when the model %s', async (_, proposed) => {
    const id = await saveSource(f.database, kind);
    const before = await stored();
    const { lines } = await f.say(removal, proposed(id));
    expect(lines).toMatchObject([
      { state: 'failed', reason: kind, undoable: false, opens: { kind, id } },
    ]);
    expect(await stored()).toBe(before);
  });

  test('is not changed either', async () => {
    const id = await saveSource(f.database, kind);
    const before = await stored();
    const { lines } = await f.say(correction, [asks('change', evidence(id))]);
    expect(lines).toMatchObject([{ reason: kind, opens: { kind, id } }]);
    expect(await stored()).toBe(before);
  });

  test('of several opens the list until the conversation tells which', async () => {
    const [first] = [
      await saveSource(f.database, kind),
      await saveSource(f.database, kind),
    ];
    const unknown = await f.say(removal);
    expect(unknown.lines[0].opens).toEqual({ kind });
    await f.say(removal, [asks('forget', evidence(first))]);
    const known = await f.say(removal);
    expect(known.lines[0].opens).toEqual({ kind, id: first });
  });
});

test.each([
  ['names the kind', () => [asks('forget', { words: '혈압' }, 'health')]],
  ['names what it looked up', (id: string) => [asks('forget', evidence(id))]],
])('Apple Health data stays when the model %s', async (_, proposed) => {
  const observation = healthObservation(
    'synthetic-sample',
    'blood pressure systolic',
    '2026-09-21T08:00:00.000Z',
  );
  await createRecordRepository(f.database).transaction(writer =>
    writer.put('health_observation', observation),
  );
  const before = await stored();
  const { lines } = await f.say(
    '어제 혈압 기록 지워 줘.',
    proposed(observation.id),
  );
  expect(lines).toMatchObject([{ state: 'failed', reason: 'health' }]);
  expect(lines[0].opens).toBeUndefined();
  expect(await stored()).toBe(before);
});

test('a fact about a recording is still kept as a memory', async () => {
  const words = '녹음을 들으면 잠이 잘 와요.';
  const { lines } = await f.say(words, [save(words, words)]);
  expect(lines).toMatchObject([{ action: 'save', state: 'done' }]);
  expect(await f.memories()).toEqual([words]);
});
