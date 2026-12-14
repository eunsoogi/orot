// At a Glance Health Record Summary when there are more matching imported
// documents than one search returns: documents that were not read are recorded
// and shown as not reflected even when other documents were read. Deterministic
// synthetic model responses; real model wording is not verified. Synthetic data
// only.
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
import { readMedicalDocumentReportContext } from '../../generatedReports/medicalDocumentReportContext';
import { parseSavedMedicalDocumentContext } from '../../generatedReports/medicalDocumentReportDisplay';
import { window as summaryWindow } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { watchMedicalDocumentQueries } from '../../medicalDocuments/testSupport/medicalDocumentQueryWatch';
import { overviewHealthSummaryDocumentFixture } from './overviewHealthSummaryDocumentFixture';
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
const firstChip = 'overview-artifact-health-summary-section-0-citation-0';
const shownNotices = () =>
  screen
    .queryAllByTestId(/overview-artifact-health-summary-document-notice-/)
    .map(node => String(node.props.children));

const docId = (n: number) =>
  `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`;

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

async function runManyDocuments(
  seeds: readonly {
    readonly id: string;
    readonly title: string;
    readonly examAt?: string;
  }[],
  expectedFirstChip: string,
) {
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
  let view: Awaited<ReturnType<typeof render>> | undefined;
  let store: ReturnType<typeof createConversationSessions> | undefined;
  let reopened: ReturnType<typeof createConversationSessions> | undefined;
  try {
    for (const seed of seeds)
      await saveSyntheticDocument(
        f.database,
        syntheticCheckupDocument(seed.id, seed.title),
        seed.examAt,
      );
    const watch = watchMedicalDocumentQueries(f.database);
    const options = f.services.conversationSessionOptions!;
    store = createConversationSessions(options());
    await store.synchronizeModel();
    const props = {
      active: true,
      store,
      services: f.services,
      openStorage: f.openStorage,
      onOpenSource: jest.fn(),
      onLinkError: jest.fn(),
    };
    view = await render(<Mounted {...props} />);
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId(body);
    const firstNotices = shownNotices();
    const [row] = (
      await f.database.execute('SELECT result_json FROM symptom_summary_runs')
    ).rows;
    const saved = JSON.parse(String(row?.result_json)) as {
      sources: readonly object[];
      medicalDocuments?: unknown;
    };
    const savedContext = parseSavedMedicalDocumentContext(
      saved.medicalDocuments,
    );
    // Shared handler records unread documents by default without any opt-in flag.
    const directContext = await readMedicalDocumentReportContext(f.database, {
      sources: saved.sources,
      window: summaryWindow,
    });
    expect(directContext).toEqual(savedContext);
    // Reopen reads only the saved copy; document queries must not run.
    watch.count = 0;
    watch.fail = 'display';
    reopened = createConversationSessions(options());
    await reopened.synchronizeModel();
    await view.rerender(<Mounted {...props} store={reopened} />);
    await screen.findByTestId(body);
    const reopenedNotices = shownNotices();
    expect(screen.getByTestId(firstChip)).toHaveTextContent(expectedFirstChip, {
      exact: false,
    });
    expect(watch.count).toBe(0);
    return { savedContext, firstNotices, reopenedNotices };
  } finally {
    await view?.unmount();
    reopened?.dispose();
    store?.dispose();
    f.close();
  }
}

test('unread in-period and date-unknown documents beyond the search limit are recorded and shown as not reflected', async () => {
  // Six matching documents in the summary period (plus date-unknown); the
  // document search returns 4, leaving the oldest dated and date-unknown docs.
  const seeds = [
    { id: docId(1), title: 'checkup-unknown.pdf' },
    {
      id: docId(2),
      title: 'checkup-01.pdf',
      examAt: '2026-10-01T01:00:00Z',
    },
    {
      id: docId(3),
      title: 'checkup-02.pdf',
      examAt: '2026-10-02T01:00:00Z',
    },
    {
      id: docId(4),
      title: 'checkup-03.pdf',
      examAt: '2026-10-03T01:00:00Z',
    },
    {
      id: docId(5),
      title: 'checkup-04.pdf',
      examAt: '2026-10-04T01:00:00Z',
    },
    {
      id: docId(6),
      title: 'checkup-05.pdf',
      examAt: '2026-10-04T12:00:00Z',
    },
  ];
  const { savedContext, firstNotices, reopenedNotices } =
    await runManyDocuments(seeds, 'checkup-05.pdf · 검사일 2026-10-04 · 1쪽');
  expect(Object.keys(savedContext?.citations ?? {})).toHaveLength(4);
  expect(savedContext?.notices).toEqual([
    {
      reason: 'not_read',
      documents: [
        { title: 'checkup-unknown.pdf', examDate: null },
        { title: 'checkup-01.pdf', examDate: '2026-10-01' },
      ],
    },
  ]);
  const expectedNotice =
    '이 보고서에는 가져온 문서가 반영되지 않았어요: checkup-unknown.pdf(검사일 미확인), checkup-01.pdf(검사일 2026-10-01). 반영하려면 보고서를 다시 만들어 주세요.';
  expect(firstNotices).toEqual([expectedNotice]);
  expect(reopenedNotices).toEqual([expectedNotice]);
});

test('unread documents beyond the limit stay separate from out-of-period documents', async () => {
  const seeds = [
    {
      id: docId(10),
      title: 'checkup-2020.pdf',
      examAt: '2020-03-01T00:00:00Z',
    },
    ...Array.from({ length: 6 }, (_, index) => ({
      id: docId(11 + index),
      title: `checkup-oct-${index + 1}.pdf`,
      examAt: `2026-10-0${Math.min(index + 1, 4)}T0${index + 1}:00:00Z`,
    })),
  ];
  const { savedContext, firstNotices, reopenedNotices } =
    await runManyDocuments(
      seeds,
      'checkup-oct-6.pdf · 검사일 2026-10-04 · 1쪽',
    );
  expect(Object.keys(savedContext?.citations ?? {})).toHaveLength(4);
  expect(savedContext?.notices).toEqual([
    {
      reason: 'not_read',
      documents: [
        { title: 'checkup-oct-1.pdf', examDate: '2026-10-01' },
        { title: 'checkup-oct-2.pdf', examDate: '2026-10-02' },
      ],
    },
    {
      reason: 'outside_period',
      documents: [{ title: 'checkup-2020.pdf', examDate: '2020-03-01' }],
    },
  ]);
  expect(firstNotices).toHaveLength(2);
  expect(reopenedNotices).toEqual(firstNotices);
});
