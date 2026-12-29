import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { render, screen } from '@testing-library/react-native';
import { createAgentMemory } from '@orot/agent-memory';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { appDataReads } from '../../conversationTools/appDataReads';
import { t } from '../../i18n';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { saveConversationHealthHistory } from '../../storage/conversationHealthHistory';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { HistoryMemoryDetail } from '../HistoryMemoryDetail';
import { SavedMemorySwipeRow } from '../SavedMemorySwipeRow';
import { everySavedMemoryKind } from '../testSupport/everySavedMemoryKind';
import { lookupModels, modelLookups } from '../testSupport/modelLookups';
import { ownLookupDatabase } from '../testSupport/ownLookupDatabase';
import { savedMemoryKind } from '../testSupport/savedMemoryKinds';
import { savedMemoryWords as words } from '../testSupport/savedMemoryWords';
import {
  isHistoryMemory,
  loadUnifiedLocalMemories,
  type SavedMemory,
} from '../unifiedSavedMemories';
import {
  enqueueExistingHistoryMemories,
  processStatementMemoryJobs,
} from '../userStatementMemoryProcessing';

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

const waitingNote = '수국 프로젝트의 발표는 매주 화요일이에요.';
const unindexedNote = '동백 프로젝트의 회의는 매주 목요일이에요.';
const everyWord = [...Object.values(words), waitingNote, unindexedNote];
const sharedTitle = '대화에서 남긴 기억';
// The lookups that return a saved memory or health record itself. The words of
// a note can also stand in an earlier conversation, which is another original.
const ownLookups: string[] = [appDataReads.memory, appDataReads.personal];

let store: Awaited<ReturnType<typeof everySavedMemoryKind>>;
let restoreFingerprint: () => void;

beforeAll(async () => {
  restoreFingerprint = installConsentFingerprint();
  store = await everySavedMemoryKind();
  ownLookupDatabase(store.database, createRecordRepository(store.database));
  await store.saveHistory();
}, 60_000);
afterAll(() => {
  store?.close();
  restoreFingerprint?.();
});

async function sayNote(id: string, words_: string) {
  const sessionId = `${id}-session`;
  await store.storage.createSession(
    sessionId,
    await store.storage.currentGeneration(),
  );
  const question = '기억해 줘: ' + words_;
  const request = { sessionId, sessionVersion: 0, question };
  await store.storage.startRequest({ ...request, id, createdAt: date });
  await saveConversationHealthHistory(
    store.database,
    { ...request, requestId: id, localOnly: true },
    new AbortController().signal,
  );
}

/** The two steps of the app's own background job. */
async function runBackgroundJob() {
  await enqueueExistingHistoryMemories(store.database);
  const memory = await createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(store.database),
    embedder: { embed: async texts => texts.map(() => Float32Array.of(1, 0)) },
  });
  await processStatementMemoryJobs(store.database, memory);
  await memory.close();
}

/** What the row says, to the eye and to VoiceOver. */
async function shown(row: SavedMemory) {
  const view = await render(
    <SavedMemorySwipeRow
      row={row}
      enabled={false}
      disabled={false}
      revealed={false}
      onReveal={() => {}}
      divider={false}
      onDelete={() => {}}
      onOpen={() => {}}
    />,
  );
  const entry = screen.getByTestId(`saved-memory-entry-${row.id}`);
  const mark = ` · ${t('savedMemory.notReused')}`;
  const seen = screen.queryByText(mark, { exact: false }) !== null;
  expect(entry.props.accessibilityLabel.endsWith(mark)).toBe(seen);
  await view.unmount();
  return seen;
}

/** Every listed memory whose mark differs from what the lookups return, for
 * every kind of model. Links are not part of this: they keep their own text. */
async function differences(waiting: readonly string[] = []) {
  const rows = (await loadUnifiedLocalMemories()).filter(
    row => !savedMemoryKind(row).startsWith('link '),
  );
  const looked = await Promise.all(
    Object.values(lookupModels).map(model => modelLookups(model, everyWord)),
  );
  const result: unknown[] = [];
  const marked: string[] = [];
  for (const row of rows) {
    const word = everyWord.find(text => row.text.includes(text));
    // A row that no question asks for would look closed to every model.
    if (!word) throw new Error('A listed row has no lookup: ' + row.text);
    const mark = await shown(row);
    if (mark) marked.push(word);
    for (const { found, failed } of looked) {
      expect(failed).toEqual([]);
      const read = found.some(
        item => ownLookups.includes(item.tool) && item.content.includes(word),
      );
      if (mark === (read || waiting.includes(word)))
        result.push({ word, mark, read });
    }
  }
  expect(result).toEqual([]);
  return { rows, marked: marked.sort() };
}

/** The texts of a note's detail in the order VoiceOver follows by default. */
async function detail(row: SavedMemory) {
  if (!isHistoryMemory(row)) throw new Error('Not a note.');
  const repository = createManualHistoryRepository(store.database);
  const view = await render(
    <HistoryMemoryDetail
      record={row.record}
      notReused={row.notReused}
      onChanged={jest.fn()}
      onDeleted={jest.fn()}
      openRepository={async () => repository as never}
    />,
  );
  await screen.findByTestId('history-memory-body');
  const texts = screen
    .getAllByText(/./u)
    .map(node => String(node.props.children));
  await view.unmount();
  return texts;
}

/** Two rows with one title, one of them closed to AI, are told apart. */
async function expectToldApart(rows: readonly SavedMemory[]) {
  const same = rows.filter(
    row => isHistoryMemory(row) && row.record.title === sharedTitle,
  );
  const find = (word: string) => same.find(row => row.text.includes(word))!;
  const readable = find(words.confirmedHistory);
  const closed = find(words.rememberedStatement);
  expect([await shown(readable), await shown(closed)]).toEqual([false, true]);
  const line = t('savedMemory.historicalSnapshot');
  expect(await detail(readable)).not.toContain(line);
  const texts = await detail(closed);
  expect(texts.filter(text => text === line)).toHaveLength(1);
  const at = texts.indexOf(line);
  expect(at).toBe(texts.indexOf(t('manualHistory.provenance')) + 1);
  expect(at).toBeLessThan(texts.indexOf(t('manualHistory.detail.correct')));
}

const { rememberedStatement, replyPreference, routine } = words;
const conversationNotes = [rememberedStatement, replyPreference, routine];
const conversationStatements = [words.statement, words.routineAndStatement];

test('every kind is marked exactly when no lookup returns it', async () => {
  const { rows, marked } = await differences();
  expect(new Set(rows.map(savedMemoryKind)).size).toBe(8);
  expect(marked).toEqual([words.unavailable]);
}, 60_000);

test('a new note has no mark while it waits for the background job', async () => {
  await sayNote('waiting', waitingNote);
  await sayNote('unindexed', unindexedNote);
  const { marked } = await differences([waitingNote, unindexedNote]);
  expect(marked).toEqual([words.unavailable]);
}, 60_000);

test('notes are marked once their conversation is deleted, also one never indexed', async () => {
  await store.storage.hideSession('selected', 0);
  await store.storage.hideSession('unindexed-session', 0);
  const { rows, marked } = await differences([waitingNote]);
  expect([...new Set(marked)]).toEqual(
    [
      ...conversationNotes,
      ...conversationStatements,
      words.unavailable,
      unindexedNote,
    ].sort(),
  );
  await expectToldApart(rows);
}, 60_000);

test('the undo leaves withdrawn notes marked and lets an unindexed one wait again', async () => {
  await store.storage.undoHiddenSession('selected', 1);
  await store.storage.undoHiddenSession('unindexed-session', 1);
  const { rows, marked } = await differences([waitingNote, unindexedNote]);
  expect(marked).not.toContain(unindexedNote);
  expect(marked).toEqual(expect.arrayContaining(conversationNotes));
  await expectToldApart(rows);
}, 60_000);

test('the waiting notes become readable without a mark', async () => {
  await runBackgroundJob();
  const { marked } = await differences();
  expect(marked).toEqual(expect.arrayContaining(conversationNotes));
  expect(marked).not.toContain(waitingNote);
}, 60_000);

test('a note corrected to a text that is never indexed is marked', async () => {
  const history = createManualHistoryRepository(store.database);
  const note = (await history.list()).find(row =>
    row.details.includes(waitingNote),
  )!;
  await history.correct(note.id, {
    kind: note.kind,
    title: note.title,
    details: waitingNote + ' ' + '가'.repeat(4000),
    effectiveDate: note.effectiveDate,
  });
  await runBackgroundJob();
  const { marked } = await differences();
  expect(marked).toContain(waitingNote);
}, 60_000);
