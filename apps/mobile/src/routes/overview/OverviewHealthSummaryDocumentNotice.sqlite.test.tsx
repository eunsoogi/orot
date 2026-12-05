// At a Glance Health Record Summary: a saved summary is never rewritten for
// documents it did not read. The widget says which current documents are not
// reflected and why, and asks for a new summary when one would include them.
// Deterministic synthetic model responses; real model wording is not
// verified. Synthetic data only.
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
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

const FINDING = '종합건강검진 결과 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
const BEFORE = '2026-01-01T00:00:00.000Z';
// Later than any real run of this test, so the report predates it.
const AFTER = '2099-01-01T00:00:00.000Z';
const create = 'overview-artifact-health-summary-create';
const body = 'health-summary-card';
const notices = () =>
  screen
    .queryAllByTestId(/overview-artifact-health-summary-document-notice-/)
    .map(node => String(node.props.children));
const REGENERATE = '반영하려면 보고서를 다시 만들어 주세요.';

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

/** Generates once, runs `afterSave`, then reopens with a new session store;
 * returns the notices and body text of the first display and of the reopen. */
async function generateAndReopen(
  f: Awaited<ReturnType<typeof overviewHealthSummaryFixture>>,
  afterSave: () => Promise<void>,
  finding: string,
  expected: number,
) {
  const options = f.services.conversationSessionOptions!;
  const store = createConversationSessions(options());
  await store.synchronizeModel();
  const props = {
    active: true,
    store,
    services: f.services,
    // The production At a Glance owner over the same synthetic store.
    openStorage: async () =>
      createOverviewHealthSummaryStorage(
        f.database,
        f.artifactStorage,
        () => true,
      ),
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  const view = await render(<Mounted {...props} />);
  let reopened: ReturnType<typeof createConversationSessions> | undefined;
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId(body);
    const first = notices();
    const firstBody = screen.getByTestId(body);
    expect(firstBody).toHaveTextContent(finding, { exact: false });
    await afterSave();
    reopened = createConversationSessions(options());
    await reopened.synchronizeModel();
    await view.rerender(<Mounted {...props} store={reopened} />);
    await waitFor(() => expect(notices()).toHaveLength(expected));
    expect(screen.getByTestId(body)).toHaveTextContent(finding, {
      exact: false,
    });
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    return { first, reopened: notices() };
  } finally {
    await view.unmount();
    reopened?.dispose();
    store.dispose();
  }
}

test('documents outside the period and documents imported after the summary are named with the reason, and only the latter ask for a new summary', async () => {
  const f = await overviewHealthSummaryFixture(undefined, {
    query: '콜레스테롤',
    finding: FINDING,
    data: database => ({
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      rag: passThroughRag,
    }),
  });
  try {
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+00:00',
      BEFORE,
    );
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(
        '00000000-0000-4000-8000-000000000072',
        'synthetic-checkup-2020.pdf',
      ),
      '2020-03-01T00:00:00+00:00',
      BEFORE,
    );
    const outside =
      '검사일이 요약 기간 밖이라 반영하지 않은 문서: synthetic-checkup-2020.pdf(검사일 2020-03-01)';
    const result = await generateAndReopen(
      f,
      async () => {
        await saveSyntheticDocument(
          f.database,
          syntheticCheckupDocument(
            '00000000-0000-4000-8000-000000000073',
            'synthetic-checkup-new.pdf',
          ),
          undefined,
          AFTER,
        );
      },
      FINDING,
      2,
    );
    // First display: the used document is cited; the other is explained.
    expect(result.first).toEqual([outside]);
    // The saved summary is not rewritten; the new document asks for a new one.
    expect(result.reopened).toEqual([
      `이 보고서를 만든 뒤 가져온 문서는 반영되지 않았어요: synthetic-checkup-new.pdf(검사일 미확인). ${REGENERATE}`,
      outside,
    ]);
  } finally {
    f.close();
  }
});

test('a summary that read no document, such as one saved before documents were used, says the existing document is not reflected', async () => {
  // No document search in this run, as in a summary saved before this change.
  const f = await overviewHealthSummaryFixture();
  try {
    await saveSyntheticDocument(
      f.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+00:00',
      BEFORE,
    );
    const result = await generateAndReopen(f, async () => {}, '', 1);
    const expected = `이 보고서에는 가져온 문서가 반영되지 않았어요: synthetic-checkup.pdf(검사일 2026-10-02). ${REGENERATE}`;
    expect(result).toEqual({ first: [expected], reopened: [expected] });
  } finally {
    f.close();
  }
});
