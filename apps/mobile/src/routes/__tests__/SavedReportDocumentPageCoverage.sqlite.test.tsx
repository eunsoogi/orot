import '../../generatedReports/testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockEmptyRecordings';
import {
  cleanup,
  fireEvent,
  screen,
  within,
} from '@testing-library/react-native';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { AppState } from 'react-native';
import { captureConversationSources } from '../../aiFeatures/integration/captureConversationSources';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { toolsFor } from '../../aiFeatures/integration/featureServiceExecution';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';
import { withPossibilityDocuments } from '../../storage/possibilityDocumentContext';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(),
}));
jest.mock('../../encounterReview/localEncounterProtection', () => ({
  ...jest.requireActual('../../encounterReview/localEncounterProtection'),
  bindLocalProtectedDataGeneration: jest.fn(() => null),
}));

const names = {
  partial: '합성 긴 검사 문서.pdf',
  complete: '합성 전체 문서.pdf',
  unknown: '합성 쪽 번호 없는 문서.txt',
} as const;
const id = (n: number) =>
  `00000000-0000-4000-8000-000000000${String(n).padStart(3, '0')}`;
const reportKey = 'synthetic-document-coverage';
const expectedPartial =
  '합성 긴 검사 문서.pdf(검사일 미확인): 검색 가능한 12쪽 중 6쪽을 참고 자료로 제공했어요. 필요한 쪽은 원본 문서에서 확인해 주세요.';

async function saveReport(f: Awaited<ReturnType<typeof setup>>) {
  const pdf = syntheticCheckupDocument(id(1), names.partial);
  const prefixes = 'ca3e0b871d94';
  await saveSyntheticDocument(f.db, {
    ...pdf,
    sections: [...prefixes].map((prefix, index) => ({
      ...pdf.sections[0]!,
      id: `${prefix}0000000-1111-4111-8111-111111111111`,
      pageNumber: index + 1,
    })),
  });
  await saveSyntheticDocument(
    f.db,
    syntheticCheckupDocument(id(2), names.complete),
  );
  const text = syntheticCheckupDocument(id(3), names.unknown);
  await saveSyntheticDocument(f.db, {
    ...text,
    sections: text.sections.map(({ pageNumber: _page, ...section }) => section),
  });
  const data: AiFeatureLocalData = {
    ...createLocalEvidenceData(f.db),
    repository: createLocalHealthEvidenceRepository(f.db),
    memoryStorage: { listRecords: async () => [] },
    loadMemoryRecords: async () => [],
    rag: passThroughRag,
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const tool = toolsFor(undefined, data, registry, 6, true, 'rag').find(
    item => item.id === 'local-medical-documents',
  );
  if (!tool) throw new Error('Missing ordinary local document tool.');
  const request: EvidenceSearchRequest = {
    operationRunId: 'synthetic-coverage',
    operationKey: 'synthetic-ordinary-documents',
    input: { query: '질병 가능성 보고서' },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 8,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  };
  const batch = await tool.search(request);
  if ('status' in batch)
    throw new Error('Ordinary synthetic document search failed.');
  const { sources } = await captureConversationSources(
    batch.items,
    registry,
    request.signal,
  );
  await saveSyntheticDocument(
    f.db,
    syntheticCheckupDocument(id(4), '합성 미반영 문서.pdf'),
  );
  const template = possibilityReportTemplate();
  const artifact: ConversationArtifact = {
    id: reportKey,
    sessionId: 'selected',
    createdAt: '2026-10-05T00:00:00.000Z',
    question: 'Synthetic fixture question',
    providerId: 'synthetic-local',
    modelId: 'synthetic-local',
    entryIntent: 'possibilities',
    answer: [
      `# ${template.title}`,
      ...template.sections.map(
        (section, i) => `## ${section}\nSynthetic coverage paragraph ${i + 1}.`,
      ),
    ].join('\n'),
    status: 'complete',
    sources,
    citations: sources.flatMap(source =>
      'reference' in source ? [source.reference] : [],
    ),
  };
  const prepared = await withPossibilityDocuments(f.db, artifact);
  await f.save(reportKey, prepared);
  const saved = (
    await f.storage.readSessionMany('selected', 0, [reportKey])
  )[0];
  expect(saved?.medicalDocuments).toMatchObject({
    notices: [
      {
        reason: 'not_read',
        documents: [{ title: '합성 미반영 문서.pdf', examDate: null }],
      },
      {
        reason: 'partially_read',
        documents: [
          {
            title: names.partial,
            examDate: null,
            admittedPages: 6,
            indexedPages: 12,
          },
        ],
      },
    ],
  });
  expect(saved?.medicalDocuments).toMatchObject({
    citations: expect.any(Object),
  });
  expect(saved?.sources).toHaveLength(8);
}

test.each(['recent', 'catalog'] as const)(
  'reopens the saved exact distinct page counts through Records %s',
  async entry => {
    const f = await setup();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const unexpectedSourceRead = jest.fn(async () => {
      throw new Error('Reopening consulted a live source.');
    });
    const forbiddenNetwork = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => {
        throw new Error('Unexpected network.');
      });
    try {
      await saveReport(f);
      jest
        .mocked(conversationExecutionNative)
        .mockReturnValue(recentTestExecution);
      jest
        .mocked(bindLocalProtectedDataGeneration)
        .mockReturnValue(async () => true);
      const db = guardedNativeDatabase(f.db);
      jest
        .mocked(loadRecentMaterial)
        .mockImplementation((before, options) =>
          readProtectedRecentMaterialPage(
            { database: db, isCurrent: () => true },
            before,
            options!,
          ),
        );
      const reader = createGeneratedReportReader(
        db,
        { data: unexpectedSourceRead, records: async () => f.repository },
        value => value === db,
      );
      const read = jest.spyOn(reader, 'read');
      jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
      const nav = await renderRecordsRouteTest();
      if (entry === 'catalog')
        await fireEvent.press(
          screen.getByTestId('records-open-generated-reports'),
        );
      const prefix =
        entry === 'catalog' ? 'generated-report-' : 'records-recent-source-';
      await fireEvent.press(
        await screen.findByTestId(`${prefix}conversation:${reportKey}`),
      );
      expect(nav.getSnapshot().currentRoute.name).toBe(
        'generated-report-detail',
      );
      const detail = within(
        await screen.findByTestId('generated-report-detail'),
      );
      expect(detail.getByText('Synthetic coverage paragraph 1.')).toBeVisible();
      expect(read).toHaveBeenCalledTimes(1);
      expect(unexpectedSourceRead).not.toHaveBeenCalled();
      expect(recentTestExecution.begin).not.toHaveBeenCalled();
      expect(forbiddenNetwork).not.toHaveBeenCalled();
      for (const title of [names.complete, names.unknown])
        expect(
          detail.queryByText(new RegExp(`^${title}.*검색 가능한`)),
        ).toBeNull();
      expect(detail.queryByText(/^.*합성 미반영 문서\.pdf.*$/)).toBeNull();
      expect(detail.getAllByText(expectedPartial)).toHaveLength(1);
      expect(detail.getByText(expectedPartial)).toBeVisible();
    } finally {
      await cleanup();
      jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(null);
      jest.clearAllMocks();
      forbiddenNetwork.mockRestore();
      AppState.currentState = phase;
      f.close();
    }
  },
);
