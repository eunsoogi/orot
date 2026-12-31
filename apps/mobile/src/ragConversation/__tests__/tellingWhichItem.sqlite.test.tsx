import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act } from '@testing-library/react-native';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { appDataReads } from '../../conversationTools/appDataReads';
import { save as saveSource } from '../../memory/testSupport/syntheticSources';
import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import {
  addAppointment,
  localTime,
} from '../../storage/testSupport/conversationRecords';
import { openLocalStorage } from '../../storage/secureDatabase';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { tellInApp } from '../testSupport/tellInApp';

const note = '봄마다 꽃가루 알레르기가 있어요.';
const other = '저녁마다 산책을 해요.';
const nameless = '그거 지워 줘.';
const unclear = '어느 것인지 알 수 없어 바꾸지 않았어요';
type Fields = Partial<ProposedChangeFields>;
const entry = (fields: Fields): ProposedChangeFields => ({
  action: 'forget',
  item: 'record',
  target: '',
  from: '',
  text: '',
  ...fields,
});

let f: Awaited<ReturnType<typeof tellInApp>>;
/** What the model proposes for the message that is sent now. */
let propose: (sent: LanguageModelRequest) => readonly ProposedChangeFields[];
const tell = (words: string, next: typeof propose = () => []) => {
  propose = next;
  return f.tell(words);
};
afterEach(() => f.close());

const open = async (
  provider: string,
  spoken: boolean,
  model: Partial<Parameters<typeof tellInApp>[1]['model']> = {},
) => {
  f = await tellInApp(provider, {
    spoken,
    model: { changes: sent => propose(sent), ...model },
  });
  jest
    .mocked(openLocalStorage)
    .mockResolvedValue(createRecordRepository(f.database));
  // Another conversation of the person kept both.
  for (const [requestId, text] of [
    ['a', note],
    ['b', other],
  ])
    await earlierConversationNote(f.database, {
      requestId,
      sessionId: 'elsewhere',
      text,
      kind: 'record',
    });
};
/** Lets the synthetic model read the notes with its own lookup. */
const lookingUp = () => ({
  calls: [{ name: appDataReads.personal, arguments: { query: '알레르기' } }],
  data: () => {
    const { manualHistory, readManualHistoryCandidates } =
      createLocalEvidenceData(f.database);
    return { manualHistory, readManualHistoryCandidates };
  },
});
/** Removes what the lookup showed the model beside these words. */
const forgetShown = (words: string) => (sent: LanguageModelRequest) => {
  const text = JSON.stringify(sent).replace(/\\+"/gu, '"');
  // The first request of a turn only sorts the message.
  const before = text.slice(0, text.lastIndexOf(words) + 1);
  const id = [...before.matchAll(/"evidenceId":"([^"]+)"/gu)].at(-1)?.[1];
  return id ? [entry({ target: id })] : [];
};

describe.each([
  [APPLE_PROVIDER_ID, 'typed', false],
  [APPLE_PROVIDER_ID, 'spoken', true],
  ['anthropic-api', 'typed', false],
  ['anthropic-api', 'spoken', true],
])('%s, %s', (provider, _, spoken) => {
  test('a request that names nothing means what this answer looked up', async () => {
    await open(provider, spoken, lookingUp());
    await tell(nameless, forgetShown(note));
    expect(f.lines()).toEqual([`기록을 삭제했어요 · ${note} | 실행 취소`]);
    expect(await f.savedNotes()).toEqual([other]);
    expect(f.alert).not.toHaveBeenCalled();
  });

  test('it never means an item that the conversation did not show', async () => {
    await open(provider, spoken);
    await tell(nameless, () => [entry({ target: '꽃가루' })]);
    expect(f.lines()).toEqual([unclear]);
    expect((await f.savedNotes()).sort()).toEqual([note, other].sort());
    // The item of a status line is one that the conversation showed.
    const said = '저는 우유를 싫어해요.';
    await tell(said, () => [savedWords(said)]);
    await tell(nameless, () => [entry({ item: 'memory', target: '우유' })]);
    expect(f.lines().at(-1)).toBe(`기억을 삭제했어요 · ${said} | 실행 취소`);
    expect((await f.savedNotes()).sort()).toEqual([note, other].sort());
  });

  test('a wrong sentence or name of the model changes no health fact', async () => {
    await open(provider, spoken);
    const said = '저는 고혈압은 있는데 당뇨는 없어요.';
    await tell(said, () => [savedWords('당뇨', '당뇨가 있어요.')]);
    expect(f.lines()).toEqual(['기억에 저장했어요 | 보기 | 실행 취소']);
    const all = [note, other, said].sort();
    expect((await f.savedNotes()).sort()).toEqual(all);
    await tell('저혈압 기억 지워 줘.', () => [
      entry({ item: 'memory', target: '고혈압' }),
    ]);
    expect(f.lines().at(-1)).toBe(unclear);
    expect((await f.savedNotes()).sort()).toEqual(all);
  });

  test('a question about which one is an ordinary answer', async () => {
    const question = '꽃가루 알레르기와 산책 중 어느 기록을 지울까요?';
    await open(provider, spoken, { reply: question });
    await tell('기록 하나 지워 줘.');
    expect(f.session().messages.at(-1)!.content).toContain(question);
    expect(f.lines()).toEqual([]);
    expect(f.alert).not.toHaveBeenCalled();
    expect((await f.savedNotes()).sort()).toEqual([note, other].sort());
    // The person names one in the next message.
    await tell('꽃가루 알레르기 기록 지워 줘.', () => [
      entry({ target: '꽃가루' }),
    ]);
    expect(f.lines()).toEqual([`기록을 삭제했어요 · ${note} | 실행 취소`]);
    expect(await f.savedNotes()).toEqual([other]);
  });

  test('an appointment is corrected at once and taken back', async () => {
    await open(provider, spoken);
    await addAppointment(f.database, '서울내과', localTime(3, 10).at);
    const at = async () =>
      (
        await f.database.execute('SELECT payload_json FROM appointments')
      ).rows.map(row => JSON.parse(String(row.payload_json)).effectiveAt);
    const words = '서울내과 예약을 오후 3시로 바꿔 줘.';
    await tell(words, () => [
      entry({
        action: 'change',
        target: '서울내과',
        from: words,
        text: localTime(3, 15).written,
      }),
    ]);
    expect(f.lines()).toEqual(['기록을 수정했어요 | 보기 | 실행 취소']);
    expect(await at()).toEqual([localTime(3, 15).at]);
    await f.press('보기');
    expect(f.open).toHaveBeenCalledWith({
      kind: 'appointment',
      id: 'visit-서울내과',
    });
    await f.press('실행 취소');
    expect(await at()).toEqual([localTime(3, 10).at]);
    expect(f.lines()).toEqual(['실행 취소했어요']);
    expect(f.alert).not.toHaveBeenCalled();
  });

  test('a kind that cannot be changed says so in the answer', async () => {
    await open(provider, spoken);
    const recording = await saveSource(f.database, 'recording');
    const document = await saveSource(f.database, 'document');
    await tell('그 녹음 지워 줘.', () => [entry({ item: 'recording' })]);
    await f.press('보기');
    await tell('그 문서 지워 줘.', () => [entry({ item: 'document' })]);
    await f.press('보기');
    await tell('걸음 수 기록 고쳐 줘.', () => [
      entry({ action: 'change', item: 'health', target: '걸음 수' }),
    ]);
    expect(f.lines()).toEqual([
      '녹음은 대화에서 지우거나 고칠 수 없어요 | 보기',
      '문서는 대화에서 지우거나 고칠 수 없어요 | 보기',
      'Apple 건강에서 온 데이터는 건강 앱에서 고칠 수 있어요',
    ]);
    expect(f.open.mock.calls).toEqual([
      [{ kind: 'recording', id: recording }],
      [{ kind: 'document', id: document }],
    ]);
    const { rows } = await f.database.execute('SELECT id FROM source_records');
    expect(rows.map(({ id }) => id).sort()).toEqual(
      [recording, document].sort(),
    );
  });
});

test('the end of an undo leaves the open answer as it is', async () => {
  await open('anthropic-api', false);
  await tell('꽃가루 알레르기 기록 지워 줘.', () => [
    entry({ target: '꽃가루' }),
  ]);
  const shown = [`기록을 삭제했어요 · ${note} | 실행 취소`];
  expect(f.lines()).toEqual(shown);
  const copies = async () =>
    (
      await f.database.execute(
        'SELECT request_id FROM conversation_changes WHERE copy_json IS NOT NULL',
      )
    ).rows.map(row => String(row.request_id));
  const [requestId] = await copies();
  const now = Date.now() + conversationChangeUndoMs + 1;
  jest.spyOn(Date, 'now').mockReturnValue(now);

  await act(async () => f.app.move('background'));
  await act(async () => f.app.move('active'));
  expect(f.lines()).toEqual(shown);
  expect(await copies()).toEqual([requestId]);
  // The next answer removes the copy, also when it changes nothing.
  await tell('오늘 산책하기 좋은 시간을 알려 줘.');
  expect(await copies()).toEqual([]);
  expect(f.lines()).toEqual(shown);

  // It can no longer be taken back, and the row then says so.
  await f.press('실행 취소');
  expect(await f.savedNotes()).toEqual([other]);
  expect(f.lines()).toEqual(['실행 취소하지 못했어요']);
});
