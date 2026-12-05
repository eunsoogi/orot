// At a Glance Health Record Summary with an imported, not-yet-reviewed
// checkup document: generate (deterministic synthetic response), save, first
// display and reopen. Real model wording is not verified. Synthetic data only.
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { overviewHealthSummaryDocumentFixture } from './overviewHealthSummaryDocumentFixture';
import { watchMedicalDocumentQueries } from '../../medicalDocuments/testSupport/medicalDocumentQueryWatch';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

const FINDING = '종합건강검진 결과 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
const create = 'overview-artifact-health-summary-create';
const body = 'health-summary-card';
const chip = (index: number) =>
  `overview-artifact-health-summary-section-0-citation-${index}`;

const phase = AppState.currentState;
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  AppState.currentState = 'active';
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
});
afterEach(() => {
  AppState.currentState = phase;
  restoreOverviewScene?.();
});

async function expectDocumentResult(first: number) {
  expect(screen.getByTestId(body)).toHaveTextContent(FINDING, { exact: false });
  expect(screen.getByTestId(chip(first))).toHaveTextContent(
    'synthetic-checkup.pdf · 검사일 2026-10-02 · 1쪽',
    { exact: false },
  );
  // Only two chips show at first; the rest open with the "+N" control.
  if (!screen.queryByTestId(chip(first + 1)))
    await fireEvent.press(
      screen.getByLabelText(
        t('ragConversation.conversation.moreEvidence', { count: 1 }),
      ),
    );
  expect(screen.getByTestId(chip(first + 1))).toHaveTextContent(
    'synthetic-checkup-unknown.pdf · 검사일 미확인 · 1쪽',
    { exact: false },
  );
}

test.each([
  ['with the period record', false, 1],
  ['citing only documents', true, 0],
] as const)(
  'an unreviewed checkup reaches the At a Glance summary %s, with title, exam date and page, and after reopen',
  async (_case, documentsOnly, first) => {
    const f = await overviewHealthSummaryDocumentFixture({
      query: '콜레스테롤',
      finding: FINDING,
      documentsOnly,
      data: database => ({
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        rag: passThroughRag,
      }),
    });
    // Existing documents whose text extraction finished; never re-imported.
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+00:00',
    );
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(
        '00000000-0000-4000-8000-000000000071',
        'synthetic-checkup-unknown.pdf',
      ),
    );
    const watch = watchMedicalDocumentQueries(f.database);
    const options = f.services.conversationSessionOptions!;
    const store = createConversationSessions(options());
    await store.synchronizeModel();
    const props = {
      active: true,
      store,
      services: f.services,
      openStorage: f.openStorage,
      onOpenSource: jest.fn(),
      onLinkError: jest.fn(),
    };
    const view = await render(<Mounted {...props} />);
    let reopened: ReturnType<typeof createConversationSessions> | undefined;
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
      await screen.findByTestId(body);
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      await expectDocumentResult(first);
      // Names and exam dates were fixed in the saved summary.
      const [stored] = (
        await f.database.execute('SELECT result_json FROM symptom_summary_runs')
      ).rows;
      expect(String(stored?.result_json)).toContain('"medicalDocuments"');
      // Reopen reads only the saved copy: no document query, and a failing
      // document read cannot hide the body or its chips.
      expect(watch.count).toBeGreaterThan(0);
      watch.count = 0;
      watch.fail = 'display';
      reopened = createConversationSessions(options());
      await reopened.synchronizeModel();
      await view.rerender(<Mounted {...props} store={reopened} />);
      await screen.findByTestId(body);
      await expectDocumentResult(first);
      expect(watch.count).toBe(0);
      expect(f.synthesize).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      reopened?.dispose();
      store.dispose();
      f.close();
    }
  },
);
