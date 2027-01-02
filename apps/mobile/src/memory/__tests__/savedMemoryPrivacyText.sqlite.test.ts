import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { createRecordRepository } from '@orot/storage';
import { createElement } from 'react';
import { render, screen } from '@testing-library/react-native';
import { SavedGeneratedReportDetail } from '../SavedGeneratedReportDetail';
import { SavedConversationAnswerDetail } from '../SavedConversationAnswerDetail';
import { t } from '../../i18n';
import {
  getGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { appDataReads } from '../../conversationTools/appDataReads';
import { visitQuestionsLinkMemoryDeviceOwner } from '../../storage/ordinaryConversationMemoryDeviceOwner';
import { everySavedMemoryKind } from '../testSupport/everySavedMemoryKind';
import {
  lookupModels,
  modelLookups,
  type ModelLookup,
} from '../testSupport/modelLookups';
import {
  savedMemoryKind,
  savedMemoryKinds,
  type SavedMemoryKind,
  type SavedMemoryWord,
} from '../testSupport/savedMemoryKinds';
import { ownLookupDatabase } from '../testSupport/ownLookupDatabase';
import { savedMemoryTexts } from '../testSupport/savedMemoryTexts';
import { savedMemoryWords as words } from '../testSupport/savedMemoryWords';
import {
  loadUnifiedLocalMemories,
  isGeneratedReportMemory,
  isConversationAnswerMemory,
  type SavedMemory,
} from '../unifiedSavedMemories';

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
jest.mock('../../generatedReports/readers', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/generatedReports/readers',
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
const all: Partial<Record<Model, Lookups>> = {};
const found = (model: Model) => all[model]!.found;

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
  store = await everySavedMemoryKind();
  const records = createRecordRepository(store.database);
  ownLookupDatabase(store.database, records);
  const look = (model: Model) => modelLookups(lookupModels[model], everyWord);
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
  'a model %s reads exactly the classified items, and the Memory text defers AI read scope to model settings',
  model => {
    // An unnoticed failure would make a readable kind look private.
    expect(all[model]!.failed).toEqual([]);
    const observed = classified.map(({ kind, word }) => ({
      kind,
      word,
      tools: toolsReturning(found(model), words[word]),
    }));
    expect(observed).toEqual(classified);
    for (const { privacy } of savedMemoryTexts) {
      expect(privacy).toContain(
        '이 화면을 열 때는 기억을 이 기기에서만 불러와요.',
      );
      expect(privacy).toContain('모델 설정의 전송 동의');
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

test('a sentence stored as a note and as a statement memory is returned once, as the note', () => {
  const sentence = words.routineAndStatement;
  const listed = rows.filter(row => row.text.includes(sentence));
  expect(listed.map(savedMemoryKind).sort()).toEqual([
    'history automatic note',
    'memory task_context',
  ]);
  const statement = listed.find(
    row => savedMemoryKind(row) === 'memory task_context',
  )!;
  for (const model of models) {
    const read = found(model).filter(
      item =>
        item.tool === appDataReads.memory && item.content.includes(sentence),
    );
    expect(read.length).toBeGreaterThan(0);
    expect(new Set(read.map(item => item.query)).size).toBe(read.length);
    expect(read.map(item => item.storedId)).not.toContain(statement.id);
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

const linkKinds = classified.filter(({ kind }) => kind.startsWith('link '));

test.each(linkKinds)(
  '$kind — $word: detail states provenance only; lookup eligibility stays exact',
  async ({ kind, word, tools }) => {
    for (const model of models) {
      expect(all[model]!.failed).toEqual([]);
      expect(toolsReturning(found(model), words[word])).toEqual(tools);
    }
    const row = rows.find(
      candidate =>
        savedMemoryKind(candidate) === kind &&
        (kind !== 'link answer' ||
          (isConversationAnswerMemory(candidate) &&
            candidate.artifactId ===
              (word === 'typedAnswer' ? 'answer-turn' : 'call-answer'))),
    );
    expect(row).toBeDefined();
    if (row && isGeneratedReportMemory(row)) {
      await render(
        createElement(SavedGeneratedReportDetail, {
          artifactId: row.artifactId,
          reportKind: row.reportKind,
          isReadCurrent: live,
        }),
      );
      await screen.findAllByText(words[word], { exact: false });
      expect(
        screen.getByTestId('saved-generated-report-origin'),
      ).toHaveTextContent(
        /^AI가 작성한 원본 보고서 링크예요\. 내가 말한 내용을 저장한 기억이 아니에요\.$/,
      );
      expect(
        screen.queryByText(/AI는 저장된 보고서를 찾아 읽을 수 있어요/u),
      ).toBeNull();
    } else if (row && isConversationAnswerMemory(row)) {
      await render(
        createElement(SavedConversationAnswerDetail, {
          artifactId: row.artifactId,
          isReadCurrent: live,
        }),
      );
      expect(await screen.findByText(words[word])).toBeVisible();
      expect(
        screen.getByText(t('historyDisplay.answerMemoryTitle')),
      ).toBeVisible();
      expect(screen.queryByTestId('saved-generated-report-origin')).toBeNull();
      expect(
        screen.queryByText(/AI는 저장된 보고서를 찾아 읽을 수 있어요/u),
      ).toBeNull();
    } else {
      throw new Error(
        'Memory link fixture did not resolve a supported detail.',
      );
    }
  },
);
