import { noteSubject } from '../../memory/noteSubject';
import {
  savedConversationNotes,
  type SavedConversationNotes,
} from '../../ragConversation/testSupport/savedConversationNotes';

let store: SavedConversationNotes;
beforeEach(async () => {
  store = await savedConversationNotes();
});
afterEach(() => store.close());
const details = async () =>
  (await store.notes()).map(note => note.details).sort();
// One sentence can also be stored as the statement memory of its turn.
const memories = async () => [
  ...new Set(
    (await store.storage().listRecords()).map(record =>
      record.text.split('\n').at(-1),
    ),
  ),
];

test.each([
  ['매일 책을 읽어요.', '저는 주말마다 책을 읽습니다.', true],
  ['매일 책을 읽어요.', 'I read books every Monday.', true],
  ['매일 영어를 공부해요.', '매일 한국어를 공부해요.', false],
  ['매일 피아노를 연습해요.', '매일 기타를 연습해요.', false],
  [
    '앞으로 답변은 짧게 받고 싶어요.',
    'For future replies, I prefer detailed answers.',
    true,
  ],
  [
    '앞으로 답변은 짧게 받고 싶어요.',
    '앞으로 답변은 영어로 받고 싶어요.',
    false,
  ],
  [
    '앞으로 답변은 표로 받고 싶어요.',
    '앞으로 한 번에 한 질문씩 듣고 싶어요.',
    false,
  ],
  ['저는 수국 프로젝트를 해요.', ' 저는  수국 프로젝트를 해요', true],
  // Two free sentences may share a subject. The app does not guess that.
  ['저는 수국 프로젝트를 해요.', '저는 수국 프로젝트를 끝냈어요.', false],
])('%s / %s: one subject is %s', (first, second, same) => {
  expect(noteSubject(first) === noteSubject(second)).toBe(same);
});

test('a second statement on a subject leaves one note, also in a later conversation', async () => {
  const save = store.automatic;
  await save('authored-routine', 'first', 'one', '매일 책을 읽어요.');
  await save('authored-routine', 'first', 'two', '매일 피아노를 연습해요.');
  await store.index();
  await store.reopen();
  const newer = '저는 주말마다 책을 읽어요.';
  expect((await save('authored-routine', 'second', 'three', newer)).saved).toBe(
    true,
  );
  expect(await details()).toEqual(['매일 피아노를 연습해요.', newer].sort());
  // The replaced note leaves the lookup with the save, before any indexing.
  expect(await memories()).toEqual(['매일 피아노를 연습해요.']);
  await store.index();
  expect((await memories()).sort()).toEqual(await details());
  // The conversation of the replaced note takes nothing of the newer one along.
  await store.conversations().deleteSession('first');
  expect(await details()).toEqual([newer]);
  expect(await memories()).toEqual([newer]);
});

test('the replaced note is not written again by its own request', async () => {
  const first = await store.automatic(
    'authored-routine',
    'first',
    'one',
    '매일 책을 읽어요.',
  );
  await store.automatic(
    'authored-routine',
    'second',
    'two',
    '주말마다 책을 읽어요.',
  );
  expect(await first.save()).toBe(false);
  expect(await details()).toEqual(['주말마다 책을 읽어요.']);
});

test('a note saved with a confirmation and an automatic one share the rule', async () => {
  await store.automatic(
    'authored-routine',
    'first',
    'one',
    '매일 책을 읽어요.',
  );
  await store.confirmed('second', 'two', '저는 매일 책을 읽어요.');
  expect(await details()).toEqual(['저는 매일 책을 읽어요.']);
  const plan = '라일락 프로젝트의 데모는 매주 금요일이에요.';
  await store.confirmed('second', 'three', plan);
  const again = await store.confirmed('third', 'four', plan);
  expect((await store.notes()).filter(note => note.details === plan)).toEqual([
    { id: again, details: plan },
  ]);
});

test('a corrected note is replaced with all its versions', async () => {
  await store.automatic(
    'authored-routine',
    'first',
    'one',
    '매일 책을 읽어요.',
  );
  const [note] = await store.notes();
  await store.history().correct(note!.id, {
    kind: 'note',
    title: '고친 메모',
    details: '저는 평일마다 책을 읽어요.',
    effectiveDate: { status: 'unknown' },
  });
  await store.automatic(
    'authored-routine',
    'second',
    'two',
    '주말마다 책을 읽어요.',
  );
  expect(await details()).toEqual(['주말마다 책을 읽어요.']);
  expect(
    (await store.database().execute('SELECT id FROM manual_history_entries'))
      .rows,
  ).toHaveLength(1);
});

test('a late save of an earlier statement does not replace a newer one', async () => {
  const early = await store.automatic(
    'reply-preferences',
    'first',
    'one',
    '앞으로 답변은 짧게 받고 싶어요.',
  );
  expect(early.saved).toBe(true);
  // As if this save had not run before the newer statement was saved.
  const [note] = await store.notes();
  await store.history().delete(note!.id);
  await store
    .database()
    .execute('DELETE FROM ordinary_conversation_memory_notes');
  const newer = '앞으로 답변은 자세하게 받고 싶어요.';
  await store.automatic('reply-preferences', 'second', 'two', newer);
  expect(await early.save()).toBe(false);
  expect(await details()).toEqual([newer]);
});

test('stored repeats stay until something new is said about their subject', async () => {
  const repeats = ['매일 책을 읽어요.', '매주 월요일 책을 읽어요.'];
  for (const [index, text] of repeats.entries())
    await store
      .history()
      .create({
        kind: 'note',
        title: '이전 버전이 남긴 메모',
        details: text,
        effectiveDate: { status: 'unknown' },
      })
      .then(entry =>
        store
          .database()
          .execute(
            "UPDATE manual_history_entries SET id = ?, payload_json = json_set(payload_json, '$.id', ?) WHERE id = ?",
            [
              `conversation-local-memory:auto:old-${index}`,
              `conversation-local-memory:auto:old-${index}`,
              entry.id,
            ],
          ),
      );
  await store.reopen();
  await store.index();
  await store.automatic(
    'authored-routine',
    'first',
    'one',
    '매일 기타를 연습해요.',
  );
  expect(await details()).toEqual([...repeats, '매일 기타를 연습해요.'].sort());
  await store.automatic(
    'authored-routine',
    'first',
    'two',
    '주말마다 책을 읽어요.',
  );
  expect(await details()).toEqual(
    ['주말마다 책을 읽어요.', '매일 기타를 연습해요.'].sort(),
  );
});
