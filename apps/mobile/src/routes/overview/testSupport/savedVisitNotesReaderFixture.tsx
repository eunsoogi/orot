import { render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createAppointmentReminderRuntime } from '../../../appointmentReminders/AppointmentReminderContext';
import { GeneratedReportDetailDestination } from '../../../generatedReports/GeneratedReportDetailDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../../generatedReports/readers';
import { OverviewVisitArtifactBoundary } from '../OverviewOwnedArtifacts';
import { installSavedVisitReturnFixture } from './savedVisitReturnFixture';
import { savedVisitOverviewScene } from './savedVisitOverviewScene';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
type Place = 'Records' | 'Overview';

async function records(f: Fixture) {
  const reader = createGeneratedReportReader(f.database, {
    data: async () => localData([]).data,
    records: async () => f.records,
  });
  jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
  const row = (await reader.list()).find(
    value => value.kind === 'visit_questions',
  );
  if (!row) throw Error('Missing real synthetic Records catalog row');
  return <GeneratedReportDetailDestination active row={row} />;
}

function overview(f: Fixture, prepare: jest.Mock) {
  const runtime = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  const registry = new LocalEvidenceReferenceRegistry();
  return savedVisitOverviewScene(
    runtime,
    prepare,
    <OverviewVisitArtifactBoundary
      appointment={f.prepared.appointment}
      appointmentState="ready"
      loadSaved={appointmentId =>
        loadSavedVisitQuestionState({
          appointmentId,
          records: f.records,
          registry,
        })
      }
      render={visit => <>{visit}</>}
    />,
  );
}

/** One actual saved-row reader and lifecycle fixture for both note suites. */
export function savedVisitNotesReaderFixture(
  place: Place,
  topic?: Parameters<typeof visitHealthFixture>[0],
) {
  const previous = AppState.currentState;
  const prepare = jest.fn();
  let f: Fixture;
  let lifecycle: ReturnType<typeof installSavedVisitReturnFixture>;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  beforeEach(async () => {
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    f = await visitHealthFixture(topic);
    lifecycle = installSavedVisitReturnFixture();
    prepare.mockClear();
  });
  afterEach(async () => {
    await view?.unmount();
    view = undefined;
    f.close();
    lifecycle.restore();
    AppState.currentState = previous;
    jest.useRealTimers();
  });
  return {
    get f() {
      return f;
    },
    get lifecycle() {
      return lifecycle;
    },
    prepare,
    async open() {
      view = await render(
        place === 'Records' ? await records(f) : overview(f, prepare),
      );
    },
  };
}
