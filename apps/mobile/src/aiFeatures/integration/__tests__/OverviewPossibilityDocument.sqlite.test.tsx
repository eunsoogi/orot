// At a Glance Disease Possibility with an imported, not-yet-reviewed checkup
// document: deterministic synthetic model responses drive generation, save,
// first display and reopen. Real model wording is not verified. Synthetic data.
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
import { withMedicalDocumentContext } from '../../../generatedReports/medicalDocumentReportContext';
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
import { expectStartupPreview } from '../testSupport/startupPossibilityPreview';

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
// The only entry point that reads imported documents for a saved report.
jest.mock('../../../generatedReports/medicalDocumentReportContext', () => {
  const actual = jest.requireActual(
    '../../../generatedReports/medicalDocumentReportContext',
  );
  return { ...actual, withMedicalDocumentContext: jest.fn() };
});
registerOverviewNativeSceneFixture();

const prompt =
  '검진 결과 콜레스테롤로 어떤 질환 가능성이 있는지 보고서를 작성해 줘';
const FINDING = '종합건강검진 결과에 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
const LABEL = 'synthetic-checkup.pdf · 검사일 2035-02-20 · 1쪽';
const NOT_SAVED =
  '가져온 문서 정보 없이 저장된 보고서예요. 새 문서를 반영하려면 보고서를 다시 만들어 주세요.';

test.each([
  ...conversationTemplateAdapters.map(adapter => [adapter, false] as const),
  [conversationTemplateAdapters[0]!, true] as const,
])(
  '%s (save-time document read fails: %s) shows the checkup finding with its saved source in At a Glance and after reopen',
  async (adapter, failSave) => {
    jest.clearAllMocks();
    const model = syntheticDocumentPossibilityModel(FINDING);
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'possibilities',
      model.respond,
    );
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    let records: Parameters<typeof saveSyntheticDocument>[0] | undefined;
    const actual = jest.requireActual(
      '../../../generatedReports/medicalDocumentReportContext',
    ).withMedicalDocumentContext as typeof withMedicalDocumentContext;
    // A failing read: every document query rejects at save.
    jest
      .mocked(withMedicalDocumentContext)
      .mockImplementation((db, value) =>
        failSave
          ? actual(
              { ...db, execute: () => Promise.reject(new Error('x')) },
              value,
            )
          : actual(db, value),
      );
    const feature = await createMountedShortcutRoundTrip(
      async database => {
        records = database;
        const repository = createRecordRepository(database);
        // An existing document whose text extraction finished; never re-imported.
        if (
          !(await repository.get(
            'source_record',
            syntheticCheckupDocument().id,
          ))
        )
          await saveSyntheticDocument(
            database,
            syntheticCheckupDocument(),
            '2035-02-20T00:00:00+09:00',
          );
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        // The current-source check reads the same synthetic store.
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
    const expectWidget = async () => {
      const widget = screen.getByTestId('overview-possibility-artifact');
      expect(await within(widget).findByText(FINDING)).toBeVisible();
      // A failed save-time read keeps the report with its generic source.
      expect(
        within(widget).getByText(failSave ? '건강 기록' : LABEL),
      ).toBeVisible();
    };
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
      expect(Boolean(saved?.medicalDocuments)).toBe(!failSave);
      await expectWidget();
      await expectStartupPreview(records!, failSave ? '건강 기록' : LABEL);
      // A later import does not change the saved report; reopen reads no document.
      await saveSyntheticDocument(
        records!,
        syntheticCheckupDocument(
          '00000000-0000-4000-8000-000000000073',
          'synthetic-checkup-new.pdf',
        ),
        undefined,
        '2099-01-01T00:00:00.000Z',
      );
      jest.mocked(withMedicalDocumentContext).mockClear();
      await feature.reopen();
      await expectWidget();
      // Only a report saved without document context asks for a new report.
      const notice = screen.queryByTestId(
        'overview-possibility-document-notice-0',
      );
      if (failSave) expect(notice).toHaveTextContent(NOT_SAVED);
      else expect(notice).toBeNull();
      expect(withMedicalDocumentContext).not.toHaveBeenCalled();
      expect(model.finals()).toBe(1);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
