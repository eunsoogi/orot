// At a Glance Disease Possibility for a broad request when there are more
// imported pages than one document read returns: every document's first page
// is read before any document's later pages, and documents that still could
// not be read are named in the saved notice. Deterministic synthetic model
// responses; real model wording is not verified. Synthetic data only.
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import type { StagedMedicalDocument } from '../../../medicalDocuments/medicalDocumentNativeBridge';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { parseSavedMedicalDocumentContext } from '../../../generatedReports/medicalDocumentReportDisplay';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';
import { syntheticDocumentPossibilityModel } from '../testSupport/syntheticDocumentPossibilityModel';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const prompt = '질병 가능성 보고서를 작성해 줘';
const FINDING = '가져온 문서에 검사 수치가 기록돼 있어요.';

type Seed = {
  readonly document: StagedMedicalDocument;
  readonly examAt?: string;
};

const id = (n: number) =>
  `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
const photo = (n: number, title: string, examAt?: string): Seed => ({
  document: syntheticCheckupDocument(
    id(n),
    title,
    `검사 결과지 ${n} (합성 예시)\n중성지방 ${150 + n} mg/dL`,
  ),
  examAt,
});
/** A synthetic report with one excerpt per page. */
function pdf(n: number, pages: number, examAt?: string): Seed {
  const sections = Array.from({ length: pages }, (_, index) => {
    const text = `종합검진 ${index + 1}쪽 (합성 예시)\n항목 ${index + 1}`;
    return {
      id: `${id(n)}-page-${index + 1}`,
      text,
      pageNumber: index + 1,
      startOffset: 0,
      endOffset: text.length,
    };
  });
  return {
    document: {
      ...syntheticCheckupDocument(id(n), '종합검진.pdf'),
      sections,
    },
    examAt,
  };
}
const HEIC = photo(1, '사진.heic');
const JPG = photo(2, '사진.jpg', '2035-02-20T00:00:00+09:00');
const recent = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    photo(
      10 + index,
      `최근-${index + 1}.jpg`,
      `2035-03-${String(10 + index).padStart(2, '0')}T00:00:00+09:00`,
    ),
  );

async function broadReport(seeds: readonly Seed[]) {
  const model = syntheticDocumentPossibilityModel(FINDING, {
    tool: 'local-medical-documents',
    query: '질병 가능성 보고서',
  });
  stockConversationTemplateTransport(
    conversationTemplateAdapters[0]!,
    () => 'possibilities',
    model.respond,
  );
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      if (!(await repository.get('source_record', seeds[0]!.document.id)))
        for (const seed of seeds)
          await saveSyntheticDocument(database, seed.document, seed.examAt);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      jest.mocked(openLocalStorage).mockResolvedValue(repository);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === database);
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        ...createLocalEvidenceData(database),
        rag: passThroughRag,
        repository: createLocalHealthEvidenceRepository(database),
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      };
      const dependencies = {
        loadLocalData: async () => data,
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    },
    { archiveOwner: true, overview: true },
  );
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  try {
    await feature.mount();
    await screen.findByText(
      '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
    );
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      prompt,
    );
    await waitFor(() =>
      expect(screen.getByTestId('rag-conversation-send').props.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      screen.getByTestId('rag-conversation-send').props.onComposerPress();
    });
    await waitFor(async () => {
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      );
    });
    const [completion] = await feature.storage().listCompletionIdentities();
    const saved = await feature.storage().read(completion!.messageId);
    const spans = new Set(
      saved?.sources.flatMap(source =>
        'records' in source
          ? source.records
              .filter(row => row.kind === 'evidence_span')
              .map(row => row.id)
          : [],
      ),
    );
    // Documents with at least one page in the saved report input.
    const read = seeds
      .filter(seed => seed.document.sections.some(s => spans.has(s.id)))
      .map(seed => seed.document.displayName);
    const notices = parseSavedMedicalDocumentContext(
      saved?.medicalDocuments,
    )?.notices;
    return { read, pages: spans.size, notices };
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
}

beforeEach(() => jest.clearAllMocks());

test('six recent dated photos do not crowd out the HEIC and JPG photos', async () => {
  const { read, pages, notices } = await broadReport([HEIC, JPG, ...recent(6)]);
  expect(pages).toBe(8);
  expect(read).toEqual(expect.arrayContaining(['사진.heic', '사진.jpg']));
  expect(read).toHaveLength(8);
  expect(notices).toEqual([]);
});

const partialDocumentNotice = (examDate: string | null) => ({
  reason: 'partially_read',
  documents: [
    { title: '종합검진.pdf', examDate, admittedPages: 6, indexedPages: 7 },
  ],
});

test('a dated seven-page report does not crowd out the HEIC and JPG photos', async () => {
  const { read, pages, notices } = await broadReport([
    HEIC,
    JPG,
    pdf(30, 7, '2035-03-20T00:00:00+09:00'),
  ]);
  expect(pages).toBe(8);
  expect(read).toEqual(['사진.heic', '사진.jpg', '종합검진.pdf']);
  expect(notices).toEqual([partialDocumentNotice('2035-03-20')]);
});

test('a date-unknown seven-page report does not crowd out the date-unknown HEIC photo', async () => {
  // The HEIC sorts after every page of the report among date-unknown
  // excerpts (equal rank, larger ID), as with real random document IDs.
  const { read, notices } = await broadReport([
    photo(99, '사진.heic'),
    JPG,
    pdf(31, 7),
  ]);
  expect(read).toEqual(['사진.heic', '사진.jpg', '종합검진.pdf']);
  expect(notices).toEqual([partialDocumentNotice(null)]);
});

test('documents beyond one read are named as not reflected even when others were read', async () => {
  // Ten one-page documents for an eight-excerpt read: dated documents come
  // first (newest first), so the oldest dated photo and the HEIC are left.
  const { read, notices } = await broadReport([HEIC, JPG, ...recent(8)]);
  expect(read).toHaveLength(8);
  expect(read).not.toContain('사진.heic');
  expect(read).not.toContain('사진.jpg');
  expect(notices).toEqual([
    {
      reason: 'not_read',
      documents: [
        { title: '사진.heic', examDate: null },
        { title: '사진.jpg', examDate: '2035-02-20' },
      ],
    },
  ]);
});
