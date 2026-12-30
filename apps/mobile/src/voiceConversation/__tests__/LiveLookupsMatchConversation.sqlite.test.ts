import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { STORAGE_TABLES, type RecordKind } from '@orot/storage';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  lookupModels,
  modelLookups,
} from '../../memory/testSupport/modelLookups';
import {
  savedMemoryKinds,
  type SavedMemoryKind,
  type SavedMemoryWord,
} from '../../memory/testSupport/savedMemoryKinds';
import { savedMemoryWords } from '../../memory/testSupport/savedMemoryWords';
import {
  recordingTitle,
  recordMarkers,
  researchMarker,
} from '../testSupport/everyLookupKind';
import {
  liveToolsConsentLimits,
  liveToolsConsentSentence,
  memoryConsentWords,
  recordConsentWords,
  researchConsentWords,
} from '../testSupport/liveToolsConsentWords';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

const { records, memory, summaries, conversations, research } =
  conversationToolIds;

/** Each stored kind, the words only it holds, and the lookup that returns it. */
const recordCases = (
  Object.entries(recordMarkers) as [RecordKind, readonly string[]][]
).flatMap(([kind, markers]) =>
  markers.map(marker => ({ kind: kind as string, tool: records, marker })),
);
const memoryCases = (
  Object.entries(savedMemoryKinds) as [
    SavedMemoryKind,
    Partial<Record<SavedMemoryWord, readonly string[]>>,
  ][]
)
  // Links are a way to find a report again; the report is read from its own
  // lookup below.
  .filter(([kind]) => !kind.startsWith('link '))
  .flatMap(([kind, items]) =>
    Object.entries(items).flatMap(([word, tools]) =>
      tools
        .filter(tool => tool === memory)
        .map(tool => ({
          kind: kind as string,
          tool,
          marker: savedMemoryWords[word as SavedMemoryWord],
        })),
    ),
  );
const savedCases = [
  {
    kind: 'daily report',
    tool: summaries,
    marker: savedMemoryWords.dailyReport,
  },
  {
    kind: 'previous conversation',
    tool: conversations,
    marker: savedMemoryWords.typedAnswer,
  },
  { kind: 'saved research', tool: research, marker: researchMarker },
];
const cases = [...recordCases, ...memoryCases, ...savedCases];

/** A turn names each source with its own short alias. */
const withoutAliases = (text: string) =>
  text.replace(/\b(local-id|e|s|er|sr)-?\d+\b/gu, '$1#');

let store: Awaited<ReturnType<typeof lookupCallStore>>;
let call: Awaited<ReturnType<typeof openLookupCall>>;
let conversation: Awaited<ReturnType<typeof modelLookups>>;
beforeAll(async () => {
  store = await lookupCallStore();
  call = await openLookupCall();
  conversation = await modelLookups(lookupModels['in the cloud'], [
    ...new Set(cases.map(({ marker }) => marker)),
  ]);
}, 90_000);
afterAll(() => {
  call?.close();
  store?.close();
});

test.each(cases)(
  'a call returns what Conversation returns: $kind, $marker',
  async ({ tool, marker }) => {
    const said = await call.ask(tool, { query: marker });
    const item = said.items.find(({ content }) => content.includes(marker));
    const typed = conversation.found.find(
      row =>
        row.tool === tool &&
        row.query === marker &&
        row.content.includes(marker),
    );
    expect(conversation.failed).toEqual([]);
    expect(typed).toBeDefined();
    expect(item && withoutAliases(item.content)).toBe(
      withoutAliases(typed!.content),
    );
  },
);

test('a call returns the transcript of a saved recording', async () => {
  const [marker] = recordMarkers.transcript_segment;
  const said = await call.ask(conversationToolIds.recordingTranscript, {
    query: marker,
    title: recordingTitle,
  });
  expect(said.items.map(({ content }) => content).join()).toContain(marker);
});

test('the voice tools agreement names every kind a call can return', () => {
  expect(Object.keys(recordConsentWords).sort()).toEqual(
    Object.keys(STORAGE_TABLES).sort(),
  );
  expect(Object.keys(memoryConsentWords).sort()).toEqual(
    Object.keys(savedMemoryKinds).sort(),
  );
  for (const [kind, words] of [
    ...Object.entries(recordConsentWords),
    ...Object.entries(memoryConsentWords),
    ['saved research', researchConsentWords] as const,
  ]) {
    expect({ kind, named: words.length > 0 }).toEqual({ kind, named: true });
    for (const word of words) expect(liveToolsConsentSentence).toContain(word);
  }
});

test('the voice tools agreement has the reviewed first sentence', () => {
  expect(liveToolsConsentSentence).toBe(
    '음성 대화에서 같은 대화 도구를 쓸 때, 이 통화에 필요한 질문과 대화 내용, 선택한 건강 기록, 가져온 의료 문서에서 읽은 텍스트, 녹음 전사문, 저장된 기억, 이전 대화, 생성 결과, 저장해 둔 연구 자료, 진료 예약과 캘린더 일정 제목, 진료 기록과 요약, 진료에서 받은 답 및 통화 중 새로 찾은 검색 결과를 전송합니다.',
  );
});

test('the voice tools agreement keeps the reviewed text after its first sentence', () => {
  expect(liveToolsConsentLimits).toEqual([
    '원본 사진과 파일은 전송하지 않습니다. 검색어는 모델 설정의 별도 공개 검색 동의에 따라 전송합니다. 공개 웹검색에 동의하면 해당 제공자의 검색 서비스로, 의학 문헌 검색에 동의하면 Europe PMC로 해당 검색어를 전송합니다.',
    '기억과 기록의 저장, 수정, 삭제는 통화에서 말한 내용에 따라 이 기기에서 바로 이루어지고, 결과를 대화에 표시합니다.',
  ]);
});
