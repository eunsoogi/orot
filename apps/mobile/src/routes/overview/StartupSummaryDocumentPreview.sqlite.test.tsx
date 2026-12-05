// The startup (splash) preview of a saved Health Record Summary shows the
// saved document source labels and notices before any document query, as
// inert chips. Deterministic synthetic model responses; real model wording is
// not verified. Synthetic data only.
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository } from '@orot/storage';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { overviewHealthSummaryDocumentFixture } from './overviewHealthSummaryDocumentFixture';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from './StartupOverviewReportViews';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  installProtection,
  now,
  openFixture,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}
function Preview() {
  return useStartupOverviewReportViews().summary ?? null;
}

const FINDING = '종합건강검진 결과 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
const LABEL = 'synthetic-checkup.pdf · 검사일 2026-10-02 · 1쪽';
const OUTSIDE =
  '검사일이 보고서 기간 밖이라 반영하지 않은 문서: synthetic-checkup-2020.pdf(검사일 2020-03-01). 포함하려면 기간을 넓혀 보고서를 다시 만들어 주세요.';
const NOT_SAVED =
  '가져온 문서 정보 없이 저장된 보고서예요. 새 문서를 반영하려면 보고서를 다시 만들어 주세요.';
const RUNS = 7;

test.each([
  ['the saved document chip and notice', false],
  ['the regenerate notice for a summary saved without document context', true],
] as const)(
  `the startup Summary preview shows %s before any document query (${RUNS} reads)`,
  async (_case, legacy) => {
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const native = NativeModules.ConversationExecutionModule;
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: async () => true,
    };
    const scene = installOverviewNativeSceneFixture();
    installProtection(true);
    const f = await overviewHealthSummaryDocumentFixture({
      query: '콜레스테롤',
      finding: FINDING,
      documentsOnly: true,
      data: database => ({
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        rag: passThroughRag,
      }),
    });
    const sql = jest.fn(f.database.execute.bind(f.database));
    const { database, storage } = await openFixture({
      ...f,
      database: { ...f.database, execute: sql },
    });
    const store = createConversationSessions(
      f.services.conversationSessionOptions!(),
    );
    const controller = new AbortController();
    const model = { providerId: apple.provider.id, modelId: apple.modelId };
    const body = 'health-summary-card';
    const chip = 'overview-artifact-health-summary-section-0-citation-0';
    const notice = 'overview-artifact-health-summary-document-notice-0';
    try {
      jest.mocked(getGenericPassword).mockResolvedValue({
        service: 'com.orot.mobile.provider-selection.v1',
        username: 'provider-selection',
        password: JSON.stringify(model),
        storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
      });
      await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => true,
      );
      await saveSyntheticDocument(
        f.database,
        syntheticCheckupDocument(),
        '2026-10-02T00:00:00+00:00',
      );
      await saveSyntheticDocument(
        f.database,
        syntheticCheckupDocument(
          '00000000-0000-4000-8000-000000000072',
          'synthetic-checkup-2020.pdf',
        ),
        '2020-03-01T00:00:00+00:00',
      );
      await store.synchronizeModel();
      const seed = await render(
        <Summary
          active
          store={store}
          services={f.services}
          openStorage={f.openStorage}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />,
      );
      await fireEvent.press(
        screen.getByTestId('overview-artifact-health-summary-create'),
      );
      expect(await screen.findByTestId(body)).toBeVisible();
      await seed.unmount();
      // An older saved summary: the same row without the document context field.
      if (legacy)
        await f.database.execute(
          `UPDATE symptom_summary_runs
           SET result_json = json_remove(result_json, '$.medicalDocuments')`,
        );
      await storage.continuousSession(
        model,
        'startup',
        new Date(now).toISOString(),
        controller.signal,
      );
      await ensureConversationArtifactSchema(database);
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      let shown = 0;
      for (let run = 0; run < RUNS; run++) {
        sql.mockClear();
        const reports = await readStartupOverviewReports({
          database,
          isCurrentDatabase: candidate => candidate === database,
          signal: controller.signal,
          selected: new Set(['summary']),
        });
        expect(reports.summary.status).toBe('ready');
        const view = await render(
          <StartupOverviewReportInputs.Provider
            value={{ state: 'checked', reports }}
          >
            <Preview />
          </StartupOverviewReportInputs.Provider>,
        );
        try {
          expect(screen.getByTestId(body)).toHaveTextContent(FINDING, {
            exact: false,
          });
          const label = screen.getByTestId(chip);
          expect(label).toHaveTextContent(legacy ? '건강 기록' : LABEL, {
            exact: false,
          });
          // Inert: the preview offers no source action.
          expect(
            within(label)
              .queryAllByRole('button')
              .concat(label)
              .some(node => node.props.accessibilityState?.disabled === true),
          ).toBe(true);
          expect(screen.getByTestId(notice)).toHaveTextContent(
            legacy ? NOT_SAVED : OUTSIDE,
          );
          const documentQueries = sql.mock.calls.filter(([statement]) =>
            String(statement).includes("'medical_document'"),
          );
          expect(documentQueries).toEqual([]);
          shown++;
        } finally {
          await view.unmount();
        }
      }
      expect(shown).toBe(RUNS);
      // Startup display makes no model call.
      expect(f.synthesize).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
      store.dispose();
      scene.restore();
      NativeModules.ConversationExecutionModule = native;
      app.restore();
      AppState.currentState = originalPhase;
      f.close();
    }
  },
);
