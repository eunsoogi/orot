import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { createRecordRepository } from '@orot/storage';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import {
  applyConversationChanges,
  recordConversationChange,
} from '../../storage/conversationChanges';
import {
  readConversationChanges,
  undoConversationChange,
} from '../../storage/conversationChangeLines';
import {
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  change,
  forget,
} from '../../storage/testSupport/conversationChangeFixture';
import { everySavedMemoryKind } from '../testSupport/everySavedMemoryKind';
import { savedBookmarkId } from '../savedBookmarkIds';
import { loadUnifiedLocalMemories } from '../unifiedSavedMemories';

jest.mock('../unifiedSavedMemories', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/unifiedSavedMemories',
  ),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/openSavedGeneratedReportReferences',
  ),
);

let f: Awaited<ReturnType<typeof everySavedMemoryKind>>;
// Every test ends with what it started with.
beforeAll(async () => {
  installConsentFingerprint();
  f = await everySavedMemoryKind();
  await f.saveHistory();
  await f.saveLinks();
});
afterAll(() => f.close());
beforeEach(() => {
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockResolvedValue(f.database as never);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  jest
    .mocked(openLocalStorage)
    .mockResolvedValue(createRecordRepository(f.database as never));
  jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(true);
});

type Row = Awaited<ReturnType<typeof loadUnifiedLocalMemories>>[number];
/** What the Memory screen lists, without the identity of a row. */
const listed = async () => {
  const rows = await loadUnifiedLocalMemories();
  return rows
    .map((row: Row) => {
      const { sourceKind, reportKind, savedAt, artifactId } = row as Record<
        string,
        unknown
      >;
      return [sourceKind, reportKind, artifactId, savedAt, row.text].join('|');
    })
    .sort();
};
const linesOf = async (requestId: string) =>
  (await readConversationChanges(f.database, [requestId])).get(requestId) ?? [];
let turns = 0;
const say = async (
  question: string,
  proposed: Parameters<typeof applyConversationChanges>[2],
) => {
  const requestId = `said-${++turns}`;
  const sessionId = 'selected';
  await f.storage.append({
    id: requestId,
    sessionId,
    question,
    createdAt: new Date().toISOString(),
    providerId: 'synthetic',
    modelId: 'synthetic',
    answer: 'A synthetic answer.',
    status: 'complete',
    sources: [],
  });
  await applyConversationChanges(
    f.database,
    { requestId, sessionId, question },
    proposed,
  );
  return linesOf(requestId);
};
/** Puts the other item of a kind aside, so a request names one, and returns
 * the step that brings it back. */
const aside =
  (table: string, where = '1') =>
  async () => {
    const { rows } = await f.database.execute(
      `SELECT * FROM ${table} WHERE ${where}`,
    );
    expect(rows).toHaveLength(1);
    await f.database.execute(`DELETE FROM ${table} WHERE ${where}`);
    const columns = Object.keys(rows[0]!);
    return () =>
      f.database.execute(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        Object.values(rows[0]!),
      );
  };
const answers = 'saved_conversation_answer_refs';
/** The text of a heard answer goes with its link, and comes back before it. */
const heardAnswer = async () => {
  const text = await aside('heard_call_answers')();
  await text();
  const link = await aside(answers, "artifact_id = 'call-answer'")();
  return async () => {
    await text();
    return link();
  };
};

test.each<[string, string, ReturnType<typeof aside> | undefined]>([
  ['일일 요약 지워 줘.', '일일 요약', undefined],
  ['건강 요약 지워 줘.', '건강 요약', aside('saved_health_summary_sections')],
  [
    '건강 요약에서 보관한 부분 지워 줘.',
    '건강 요약',
    aside('saved_health_summary_refs'),
  ],
  [
    '질병 가능성 보고서 지워 줘.',
    '질병 가능성',
    aside('saved_conversation_possibility_refs'),
  ],
  [
    '질병 가능성 보고서 지워 줘.',
    '질병 가능성',
    aside('saved_disease_possibility_refs'),
  ],
  ['질문 목록 지워 줘.', '질문 목록', undefined],
  ['보관한 답변 지워 줘.', '답변', heardAnswer],
  [
    '보관한 답변 지워 줘.',
    '답변',
    aside(answers, "artifact_id = 'answer-turn'"),
  ],
  [
    '검토한 질문 지워 줘.',
    '검토한 질문',
    aside(
      'agent_memory_records',
      "record_json LIKE '%without a verifiable parent%'",
    ),
  ],
  ['재즈 음악 기억 지워 줘.', '재즈 음악', undefined],
])(
  '"%s" removes "%s", and an undo brings it back as it was',
  async (message, words, alone) => {
    const back = await alone?.();
    const before = await listed();
    const [line] = await say(message, [forget(words)]);
    expect(line).toMatchObject({ action: 'forget', state: 'done' });
    const left = await listed();
    expect(before.filter(row => !left.includes(row))).toHaveLength(1);
    expect(await undoConversationChange(f.database, line!.id)).toBe(true);
    expect(await listed()).toEqual(before);
    await back?.();
  },
);

test('two kept answers leave both and ask which one', async () => {
  const before = await listed();
  const [line] = await say('보관한 답변 지워 줘.', [forget('답변')]);
  expect(line).toMatchObject({ state: 'failed', reason: 'unclear' });
  expect(await listed()).toEqual(before);
});

test.each([['일일 요약 내용을 다른 말로 고쳐 줘.', '일일 요약']])(
  '"%s" has nothing to edit and says so',
  async (message, words) => {
    const before = await listed();
    const [line] = await say(message, [change(words, '다른 말.', message)]);
    expect(line).toMatchObject({ action: 'change', state: 'failed' });
    expect(line!.reason).toBeUndefined();
    expect(await listed()).toEqual(before);
  },
);

describe('an answer that this conversation just kept', () => {
  const requestId = 'answer-turn';
  const id = savedBookmarkId('answer', requestId);
  const keep = async () => {
    await f.database.execute('DELETE FROM conversation_changes');
    await recordConversationChange(
      f.database,
      { requestId, sessionId: 'selected' },
      { item: 'memory', action: 'save' },
      { id, kind: 'bookmark' },
    );
    return linesOf(requestId);
  };

  test.each([
    ['방금 저장한 답변 기억에서 지워 줘.', '답변'],
    ['그거 지워 줘.', ''],
  ])(
    '"%s" removes it, and its first line offers nothing more',
    async (message, words) => {
      const before = await listed();
      await keep();
      const [line] = await say(message, [forget(words)]);
      expect(line).toMatchObject({ action: 'forget', state: 'done' });
      expect(await listed()).toHaveLength(before.length - 1);
      const [first] = await linesOf(requestId);
      expect(first).toMatchObject({ state: 'done', undoable: false });
      expect(first!.opens).toBeUndefined();
      expect(await undoConversationChange(f.database, line!.id)).toBe(true);
      expect(await listed()).toEqual(before);
    },
  );

  test('an undo after seven days keeps it and says so', async () => {
    const before = await listed();
    const [line] = await keep();
    const at = Date.now() + conversationChangeUndoMs + 1;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
    const remove = jest.fn(async () => true);
    expect(await undoConversationChange(f.database, line!.id, remove)).toBe(
      false,
    );
    expect(remove).not.toHaveBeenCalled();
    expect((await linesOf(requestId))[0]).toMatchObject({
      undoable: false,
      undoFailed: true,
    });
    clock.mockRestore();
    expect(await listed()).toEqual(before);
  });
});
