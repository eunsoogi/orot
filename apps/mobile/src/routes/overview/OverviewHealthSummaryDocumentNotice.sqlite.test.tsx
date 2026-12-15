// At a Glance Health Record Summary: which current documents a summary does
// not reflect, and why, is fixed when the summary is saved. Display reads only
// that saved copy, so later imports and failing document reads never change
// or hide it. Deterministic synthetic model responses; real model wording is
// not verified. Synthetic data only.
import '../../../test-support/mocks/conversationExecution';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { watchMedicalDocumentQueries } from '../../medicalDocuments/testSupport/medicalDocumentQueryWatch';
import { overviewHealthSummaryDocumentFixture } from './testSupport/overviewHealthSummaryDocumentFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

const FINDING = '종합건강검진 결과 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
const OUTSIDE =
  '검사일이 보고서 기간 밖이라 반영하지 않은 문서: synthetic-checkup-2020.pdf(검사일 2020-03-01). 포함하려면 기간을 넓혀 보고서를 다시 만들어 주세요.';
const NOT_READ =
  '이 보고서에는 가져온 문서가 반영되지 않았어요: synthetic-checkup.pdf(검사일 2026-10-02). 반영하려면 보고서를 다시 만들어 주세요.';
const NOT_SAVED =
  '가져온 문서 정보 없이 저장된 보고서예요. 새 문서를 반영하려면 보고서를 다시 만들어 주세요.';
const create = 'overview-artifact-health-summary-create';
const body = 'health-summary-card';
const firstChip = 'overview-artifact-health-summary-section-0-citation-0';
const notices = () =>
  screen
    .queryAllByTestId(/overview-artifact-health-summary-document-notice-/)
    .map(node => String(node.props.children));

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
  jest.restoreAllMocks();
});

const withDocuments = () =>
  overviewHealthSummaryDocumentFixture({
    query: '콜레스테롤',
    finding: FINDING,
    documentsOnly: true,
    data: database => ({
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      rag: passThroughRag,
    }),
  });

/** Generates once, runs `afterSave`, then reopens with a new session store
 * while every document read fails; returns what both displays showed. */
async function generateAndReopen(
  f: Awaited<ReturnType<typeof overviewHealthSummaryDocumentFixture>>,
  watch: ReturnType<typeof watchMedicalDocumentQueries>,
  afterSave: () => Promise<void> = async () => {},
  finding = FINDING,
) {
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
  const shown = () => ({
    chip: screen.queryByTestId(firstChip),
    notices: notices(),
  });
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId(body);
    const first = { notices: notices() };
    await afterSave();
    watch.count = 0;
    watch.fail = 'display';
    reopened = createConversationSessions(options());
    await reopened.synchronizeModel();
    await view.rerender(<Mounted {...props} store={reopened} />);
    await screen.findByTestId(body);
    expect(screen.getByTestId(body)).toHaveTextContent(finding, {
      exact: false,
    });
    const again = shown();
    expect(watch.count).toBe(0);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    return { first, again };
  } finally {
    await view.unmount();
    reopened?.dispose();
    store.dispose();
  }
}

test('an out-of-period document is named with its reason at save, and a later import does not change the saved summary', async () => {
  const f = await withDocuments();
  try {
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
    const watch = watchMedicalDocumentQueries(f.database);
    const { first, again } = await generateAndReopen(f, watch, async () => {
      await saveSyntheticDocument(
        f.database,
        syntheticCheckupDocument(
          '00000000-0000-4000-8000-000000000073',
          'synthetic-checkup-new.pdf',
        ),
      );
    });
    expect(first.notices).toEqual([OUTSIDE]);
    expect(again.notices).toEqual([OUTSIDE]);
    expect(again.chip).toHaveTextContent(
      'synthetic-checkup.pdf 검사일 2026-10-02 1쪽',
    );
  } finally {
    f.close();
  }
});

test('a summary that read no document says, at save, that the existing document is not reflected', async () => {
  // No document search in this run.
  const f = await overviewHealthSummaryDocumentFixture();
  try {
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+00:00',
    );
    const watch = watchMedicalDocumentQueries(f.database);
    const { first, again } = await generateAndReopen(f, watch, undefined, '');
    expect(first.notices).toEqual([NOT_READ]);
    expect(again.notices).toEqual([NOT_READ]);
  } finally {
    f.close();
  }
});

test('a summary saved before document context existed shows the regenerate notice from its saved fields, with no document query', async () => {
  const f = await withDocuments();
  try {
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+00:00',
    );
    const watch = watchMedicalDocumentQueries(f.database);
    // An older saved summary: the same row without the document context field.
    const { again } = await generateAndReopen(f, watch, async () => {
      await f.database.execute(
        `UPDATE symptom_summary_runs
           SET result_json = json_remove(result_json, '$.medicalDocuments')`,
      );
    });
    expect(again.notices).toEqual([NOT_SAVED]);
  } finally {
    f.close();
  }
});

test('a failed document read at save still saves and shows the summary with generic source chips and the regenerate notice', async () => {
  const f = await withDocuments();
  try {
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+00:00',
    );
    const watch = watchMedicalDocumentQueries(f.database);
    watch.fail = 'save';
    const { first, again } = await generateAndReopen(f, watch);
    expect(first.notices).toEqual([NOT_SAVED]);
    expect(again.notices).toEqual([NOT_SAVED]);
    expect(again.chip).toHaveTextContent('건강 기록');
  } finally {
    f.close();
  }
});
