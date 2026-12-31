import { createAgentMemory, listSavedMemories } from '@orot/agent-memory';
import { keepEarlierStatements } from '../../memory/testSupport/earlierStatementCopies';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { undoConversationChange } from '../conversationChangeLines';
import { createConversationMemorySwitch } from '../conversationMemorySwitch';
import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

type Fixture = Awaited<ReturnType<typeof conversationChangeFixture>>;
let f: Fixture;
let memory: Awaited<ReturnType<typeof createAgentMemory>>;
beforeEach(async () => {
  f = await conversationChangeFixture();
  memory = await createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(f.database),
    embedder: {
      embed: async texts => texts.map(() => Float32Array.of(1, 0)),
    },
  });
});
afterEach(async () => {
  await memory.close();
  f.close();
});

const wordsOf = (text: string) => text.slice(text.indexOf('\n') + 1);
/** What the Memory screen lists and AI can look up, of earlier copies. */
const copies = async () => {
  const listed = await listSavedMemories(
    new SqlCipherAgentMemoryStorage(f.database),
  );
  const read = await memory.recall('synthetic', { minSimilarity: 0 });
  expect(read.map(({ text }) => text).sort()).toEqual(
    listed.map(({ text }) => text).sort(),
  );
  return listed.map(({ text }) => wordsOf(text)).sort();
};
/** A message of the time when each message was kept as a whole. */
const earlier = async (question: string) => {
  const said = await f.say(question);
  await keepEarlierStatements(f.database, memory);
  return said;
};
const row = ({ lines }: Awaited<ReturnType<Fixture['say']>>) =>
  lines.map(({ action, state, reason }) =>
    [action, state, reason].filter(Boolean).join(' '),
  );
const diabetes = '저는 당뇨가 있어요.';
const elsewhere = { sessionId: 'elsewhere' };

test('a message is stored once with the switch on and not at all with it off', async () => {
  await f.say(diabetes, [save(diabetes, diabetes)]);
  await createConversationMemorySwitch(f.database).revoke();
  await f.say('저는 천식이 있어요.', [
    save('저는 천식이 있어요.', '저는 천식이 있어요.'),
  ]);
  expect(await f.memories()).toEqual([diabetes]);
  expect(await copies()).toEqual([]);
});

test.each([
  ['with a note of the same fact', true],
  ['alone', false],
])(
  'a removal takes an earlier copy %s, and an undo brings all back',
  async (_, noted) => {
    await earlier(diabetes);
    if (noted) {
      await f.database.execute('DELETE FROM agent_memory_records');
      await f.say(diabetes, [save(diabetes, diabetes)]);
      await keepEarlierStatements(f.database, memory);
    }
    const before = { notes: await f.memories(), copies: await copies() };
    expect(before).toEqual({
      notes: noted ? [diabetes] : [],
      copies: [diabetes],
    });
    const said = await f.say('당뇨 기억 지워 줘.', [forget('당뇨')], elsewhere);
    expect(row(said)).toEqual(['forget done']);
    expect(await f.memories()).toEqual([]);
    expect(await copies()).toEqual([]);
    expect(await undoConversationChange(f.database, said.lines[0].id)).toBe(
      true,
    );
    expect({ notes: await f.memories(), copies: await copies() }).toEqual(
      before,
    );
  },
);

test('a correction leaves only the new text, and an undo the earlier one', async () => {
  await earlier(diabetes);
  const message = '당뇨 기억을 고혈압으로 고쳐 줘.';
  const said = await f.say(message, [
    change('당뇨', '고혈압이 있어요.', message),
  ]);
  expect(row(said)).toEqual(['change done']);
  expect(await f.memories()).toEqual(['고혈압이 있어요.']);
  expect(await copies()).toEqual([]);
  expect(await undoConversationChange(f.database, said.lines[0].id)).toBe(true);
  expect(await f.memories()).toEqual([]);
  expect(await copies()).toEqual([diabetes]);
});

test('what else the message said stays', async () => {
  const both = '저는 당뇨가 있어요. 저는 땅콩 알레르기가 있어요.';
  await earlier(both);
  const said = await f.say('당뇨 기억 지워 줘.', [forget('당뇨')], elsewhere);
  expect(row(said)).toEqual(['forget done']);
  expect(await copies()).toEqual([]);
  expect(await f.memories()).toEqual(['저는 땅콩 알레르기가 있어요.']);
  expect(await undoConversationChange(f.database, said.lines[0].id)).toBe(true);
  expect(await copies()).toEqual([both]);
  expect(await f.memories()).toEqual([]);
});

test('a fact that an earlier copy says is not stored again', async () => {
  await earlier(diabetes);
  const said = await f.say('당뇨가 있어요.', [
    save('당뇨가 있어요.', '당뇨가 있어요'),
  ]);
  expect(said.lines).toEqual([]);
  expect(await f.memories()).toEqual([]);
});
