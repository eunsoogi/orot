import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import { createRecordRepository } from '@orot/storage';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { getGenericPassword, setGenericPassword } from 'react-native-keychain';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { appDataReads } from '../../conversationTools/appDataReads';
import { localE5NativeBackend } from '../../rag/localE5NativeBackend';
import { visitQuestionsLinkMemoryDeviceOwner } from '../../storage/ordinaryConversationMemoryDeviceOwner';
import * as secureDatabase from '../../storage/secureDatabase';
import { everySavedMemoryKind } from '../testSupport/everySavedMemoryKind';
import {
  lookupModels,
  modelLookups,
  type ModelLookup,
} from '../testSupport/modelLookups';
import {
  nameInMemoryText,
  savedMemoryKind,
  savedMemoryKinds,
  type SavedMemoryKind,
  type SavedMemoryWord,
} from '../testSupport/savedMemoryKinds';
import { savedMemoryTexts } from '../testSupport/savedMemoryTexts';
import { savedMemoryWords as words } from '../testSupport/savedMemoryWords';
import {
  loadUnifiedLocalMemories,
  type SavedMemory,
} from '../unifiedSavedMemories';

jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => ({
    addEventStoreListener: () => ({ remove() {} }),
    listEventsInRange: async (fromInclusive: string, toExclusive: string) => ({
      access: 'fullAccess',
      events: [],
      query: {
        fromInclusive,
        toExclusive,
        resultLimit: null,
        complete: true,
        omittedEventCount: 0,
      },
    }),
  }),
}));
jest.mock('../unifiedSavedMemories', () =>
  require('../../../test-support/loadWithDynamicImports').loadWithDynamicImports(
    'memory/unifiedSavedMemories',
  ),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  require('../../../test-support/loadWithDynamicImports').loadWithDynamicImports(
    'memory/openSavedGeneratedReportReferences',
  ),
);
jest.mock('../../aiFeatures/integration/localData', () =>
  require('../../../test-support/loadWithDynamicImports').loadWithDynamicImports(
    'aiFeatures/integration/localData',
  ),
);
jest.mock('../../aiFeatures/integration/conversationLocalAccess', () =>
  require('../../../test-support/loadWithDynamicImports').loadWithDynamicImports(
    'aiFeatures/integration/conversationLocalAccess',
  ),
);

type Model = keyof typeof lookupModels;
const models = Object.keys(lookupModels) as Model[];
type Lookups = Awaited<ReturnType<typeof modelLookups>>;
const everyWord = Object.values(words);
const live = () => true;

let store: Awaited<ReturnType<typeof everySavedMemoryKind>>;
let restoreFingerprint: () => void;
let withoutLinks: Lookups;
let rows: SavedMemory[];
const early: Partial<Record<Model, Lookups>> = {};
const all: Partial<Record<Model, Lookups>> = {};
const found = (model: Model) => [...early[model]!.found, ...all[model]!.found];

/** What a model received, without the aliases that each turn makes anew. */
const received = (items: readonly ModelLookup[]) =>
  items.map(({ tool, query, storedId }) => ({ tool, query, storedId }));
const toolsReturning = (items: readonly ModelLookup[], text: string) =>
  [
    ...new Set(
      items.filter(item => item.content.includes(text)).map(row => row.tool),
    ),
  ].sort();

beforeAll(async () => {
  restoreFingerprint = installConsentFingerprint();
  const keychain = new Map<string, { username: string; password: string }>();
  jest
    .mocked(getGenericPassword)
    .mockImplementation(
      async options => (keychain.get(options!.service!) ?? false) as never,
    );
  jest
    .mocked(setGenericPassword)
    .mockImplementation(async (username, password, options) => {
      keychain.set(options!.service!, { username, password });
      return {} as never;
    });
  // Equal vectors: ranking never hides an item that a tool may return.
  const vector = Array.from(
    { length: LOCAL_EMBEDDING_IDENTITY.dimension },
    () => Math.sqrt(1 / LOCAL_EMBEDDING_IDENTITY.dimension),
  );
  jest
    .mocked(localE5NativeBackend.embedBatch)
    .mockImplementation(async texts => texts.map(() => vector));
  store = await everySavedMemoryKind();
  const records = createRecordRepository(store.database);
  const secure = jest.mocked(secureDatabase);
  secure.openLocalAgentMemoryDatabase.mockResolvedValue(store.database);
  secure.openLocalStorage.mockResolvedValue(records as never);
  secure.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => owner === store.database,
  );
  secure.isCurrentLocalRecordRepository.mockImplementation(
    owner => (owner as unknown) === records,
  );
  const look = (model: Model) => modelLookups(lookupModels[model], everyWord);
  // A saved past history makes the record search fail as a whole, so the
  // other records are asked for before there is one.
  for (const model of models) early[model] = await look(model);
  await store.saveHistory();
  withoutLinks = await look('on the device');
  const visitLinks = await visitQuestionsLinkMemoryDeviceOwner.openOwner();
  expect(await visitLinks.enable(live)).toBe(true);
  expect(await store.storage.changeAutomaticDailyReportMemory(true, live)).toBe(
    true,
  );
  await store.saveLinks();
  rows = await loadUnifiedLocalMemories();
  for (const model of models) all[model] = await look(model);
}, 60_000);
afterAll(() => {
  store?.close();
  restoreFingerprint?.();
});

const classified = (
  Object.entries(savedMemoryKinds) as [
    SavedMemoryKind,
    Record<SavedMemoryWord, readonly string[]>,
  ][]
).flatMap(([kind, items]) =>
  (Object.entries(items) as [SavedMemoryWord, readonly string[]][]).map(
    ([word, tools]) => ({ kind, word, tools: [...tools].sort() }),
  ),
);

test('every kind the Memory screen lists is classified, and no other', () => {
  expect([...new Set(rows.map(savedMemoryKind))].sort()).toEqual(
    Object.keys(savedMemoryKinds).sort(),
  );
  expect(classified.map(item => item.word).sort()).toEqual(
    Object.keys(words).sort(),
  );
});

test.each(models)(
  'a model %s reads exactly the classified items, and the Memory text names each',
  model => {
    // An unnoticed failure would make a readable kind look private.
    expect(early[model]!.failed).toEqual([]);
    expect([[], [appDataReads.personal]]).toContainEqual(all[model]!.failed);
    const observed = classified.map(({ kind, word }) => ({
      kind,
      word,
      tools: toolsReturning(found(model), words[word]),
    }));
    expect(observed).toEqual(classified);
    for (const { privacy } of savedMemoryTexts)
      for (const { kind, tools } of observed)
        for (const tool of tools) {
          const name = nameInMemoryText(kind, tool);
          expect({
            kind,
            tool,
            named: !!name && privacy.includes(name),
          }).toEqual({ kind, tool, named: true });
        }
  },
);

test('the statement and review rows show the words that the Memory text uses', () => {
  for (const row of rows) {
    const kind = savedMemoryKind(row);
    if (kind === 'memory preference' || kind === 'memory task_context')
      expect(row.text).toContain('사용자가 직접 말한 내용');
    if (kind === 'memory reviewed_interaction')
      expect(row.text).toContain('검토한 질문');
  }
});

test('one sentence is a private note and a readable memory, as Settings says', () => {
  const sentence = words.routineAndStatement;
  const listed = rows.filter(row => row.text.includes(sentence));
  expect(listed.map(savedMemoryKind).sort()).toEqual([
    'history automatic note',
    'memory task_context',
  ]);
  const statement = listed.find(
    row => savedMemoryKind(row) === 'memory task_context',
  )!;
  const read = found('on the device').filter(
    item =>
      item.tool === appDataReads.memory && item.content.includes(sentence),
  );
  expect(new Set(read.map(item => item.storedId))).toEqual(
    new Set([statement.id]),
  );
  for (const { routine, authoredNote } of savedMemoryTexts)
    for (const text of [routine, authoredNote]) {
      expect(text).toContain('이 설정으로 저장한 메모 자체는');
      expect(text).toContain(
        '같은 내용이 이전 대화나 다른 기억에 남아 있으면 AI가 찾아 읽을 수 있어요.',
      );
    }
});

test('link switches and saved links change nothing a model looks up', () => {
  expect(rows.some(row => savedMemoryKind(row).startsWith('link '))).toBe(true);
  expect(received(all['on the device']!.found)).toEqual(
    received(withoutLinks.found),
  );
  for (const { dailyLink, visitLink } of savedMemoryTexts)
    for (const text of [dailyLink, visitLink])
      expect(text).toContain(
        '이 설정을 바꿔도 AI가 스스로 찾아 읽을 수 있는 내용은 바뀌지 않아요.',
      );
});
