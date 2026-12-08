// At a Glance Disease Possibility for a broad request (no test name or title)
// with imported photo documents (HEIC, JPG) whose generic titles and OCR
// words the request does not contain. Deterministic synthetic model responses;
// real model wording is not verified. Synthetic data only.
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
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

// The request names no test, value or document title.
const prompt = '질병 가능성 보고서를 작성해 줘';
const OCR =
  '혈액검사 결과지 (합성 예시)\n총콜레스테롤 245 mg/dL\n중성지방 180 mg/dL';
const FINDING =
  '가져온 혈액검사 결과지에 총콜레스테롤 245 mg/dL가 기록돼 있어요.';
// A second photo with the same generic title, so no title word is distinctive.
const OTHER_PHOTO = syntheticCheckupDocument(
  '00000000-0000-4000-8000-000000000082',
  '사진.jpg',
  '약 봉투 (합성 예시)\n아침 식후 1정',
);

test.each([
  {
    name: 'HEIC photo without a confirmed exam date',
    title: '사진.heic',
    examAt: undefined,
    label: '사진.heic · 검사일 미확인 · 1쪽',
    examDate: null,
  },
  {
    name: 'JPG photo with a user-confirmed exam date',
    title: '사진.jpg',
    examAt: '2035-02-20T00:00:00+09:00',
    label: '사진.jpg · 검사일 2035-02-20 · 1쪽',
    examDate: '2035-02-20',
  },
])(
  'a broad Disease Possibility report reads the $name and cites its original text',
  async ({ title, examAt, label, examDate }) => {
    jest.clearAllMocks();
    const model = syntheticDocumentPossibilityModel(FINDING, {
      tool: 'local-medical-documents',
      query: '질병 가능성 보고서',
    });
    const transport = stockConversationTemplateTransport(
      conversationTemplateAdapters[0]!,
      () => 'possibilities',
      model.respond,
    );
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    const photo = syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000081',
      title,
      OCR,
    );
    const feature = await createMountedShortcutRoundTrip(
      async database => {
        const repository = createRecordRepository(database);
        if (!(await repository.get('source_record', photo.id))) {
          // Imported earlier than the documents' exam dates are known; the
          // import time must never become an exam date.
          await saveSyntheticDocument(database, photo, examAt);
          await saveSyntheticDocument(database, OTHER_PHOTO);
        }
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
      expect(transport.proposals).toEqual([prompt]);
      const [completion] = await feature.storage().listCompletionIdentities();
      const saved = await feature.storage().read(completion!.messageId);
      expect(saved?.entryIntent).toBe('possibilities');
      expect(saved?.answer).toContain(FINDING);
      expect(
        saved?.sources.flatMap(source =>
          'records' in source ? source.records.map(row => row.kind) : [],
        ),
      ).toContain('evidence_span');
      // The cited excerpt keeps the confirmed date, or stays date-unknown; the
      // import time is never used as the exam date.
      const documents = parseSavedMedicalDocumentContext(
        saved?.medicalDocuments,
      );
      const citations = Object.values(documents?.citations ?? {});
      expect(citations).toHaveLength(2);
      expect(citations).toContainEqual({ title, examDate, page: 1 });
      // The other photo, also read, has no confirmed date.
      expect(citations).toContainEqual({
        title: '사진.jpg',
        examDate: null,
        page: 1,
      });
      // A read document is not reported as unreflected or outside the period.
      expect(documents?.notices).toEqual([]);
      const widget = screen.getByTestId('overview-possibility-artifact');
      expect(await within(widget).findByText(FINDING)).toBeVisible();
      expect(within(widget).getByText(label)).toBeVisible();
      expect(
        screen.queryByTestId('overview-possibility-document-notice-0'),
      ).toBeNull();
      expect(model.finals()).toBe(1);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
