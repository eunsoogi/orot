// Synthetic data only: the stored caveats, notices and undated-document mark
// of a saved list, read by the real loader in Records and in Overview.
import '../../../test-support/mocks/conversationExecution';
import '../../generatedReports/testSupport/mockReportReader';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  everyNote,
  everyNoteLine,
  expectLinesInOrder,
  notedQuestionText,
  putNotedVisitQuestion,
} from '../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import {
  consent,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { GeneratedReportDetailDestination } from '../../generatedReports/GeneratedReportDetailDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import {
  OverviewOwnedArtifacts,
  OverviewVisitArtifactBoundary,
} from './OverviewOwnedArtifacts';
import { installSavedVisitReturnFixture } from './testSupport/savedVisitReturnFixture';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
const prepare = jest.fn();

async function records(f: Fixture) {
  const reader = createGeneratedReportReader(f.database, {
    data: async () => localData([]).data,
    records: async () => f.records,
  });
  jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
  const row = (await reader.list()).find(r => r.kind === 'visit_questions')!;
  return <GeneratedReportDetailDestination active row={row} />;
}

async function overview(f: Fixture) {
  const runtime = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  const registry = new LocalEvidenceReferenceRegistry();
  return (
    <AppointmentReminderProvider runtime={runtime}>
      <OverviewOwnedArtifacts
        isCurrent={() => true}
        retainedPresentation={() => true}
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        services={createAiFeatureServices(consent, {})}
        onOpenSource={jest.fn()}
        prepare={prepare}
      >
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
        />
      </OverviewOwnedArtifacts>
    </AppointmentReminderProvider>
  );
}

describe.each([
  ['Records', records],
  ['Overview', overview],
] as const)('%s', (_place, screenOf) => {
  const previous = AppState.currentState;
  let f: Fixture;
  let lifecycle: ReturnType<typeof installSavedVisitReturnFixture>;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  beforeEach(async () => {
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    f = await visitHealthFixture();
    lifecycle = installSavedVisitReturnFixture();
  });
  afterEach(async () => {
    await view?.unmount();
    view = undefined;
    f.close();
    lifecycle.restore();
    AppState.currentState = previous;
    jest.useRealTimers();
  });
  const open = async (generation: typeof everyNote) => {
    await putNotedVisitQuestion(f.records, generation);
    const stored = await f.records.list('visit_question');
    view = await render(await screenOf(f));
    await screen.findByText(notedQuestionText);
    return stored;
  };

  test('shows every stored line below the questions and changes nothing stored', async () => {
    const stored = await open(everyNote);
    expectLinesInOrder([notedQuestionText, ...everyNoteLine]);
    expect(
      screen.queryByTestId('next-visit-caveat-truncated_results'),
    ).toBeNull();
    expect(await f.records.list('visit_question')).toEqual(stored);
    expect(prepare).not.toHaveBeenCalled();
  });

  test('keeps the same lines through app switch, background and lock', async () => {
    await open(everyNote);
    const nodes = everyNoteLine.map(line => screen.getByText(line));
    const unchanged = () =>
      everyNoteLine.forEach((line, index) =>
        expect(screen.getByText(line)).toBe(nodes[index]),
      );
    const move = async (phase: 'inactive' | 'background' | 'active') => {
      await act(async () => {
        AppState.currentState = phase;
        for (const notify of [...lifecycle.app]) notify(phase);
        for (const notify of [...lifecycle.native])
          notify({ kind: phase === 'active' ? 'foreground' : 'phase' });
      });
      unchanged();
    };
    const lock = async (available: boolean) => {
      lifecycle.setAuthorized(available);
      await act(async () => {
        for (const notify of [...lifecycle.native])
          notify({ kind: 'protectedData', available });
      });
      unchanged();
    };
    expect(lifecycle.app.size + lifecycle.native.size).toBeGreaterThan(0);
    await move('inactive');
    await move('active');
    await move('background');
    await lock(false);
    await lock(true);
    await move('active');
  });

  test('draws no box when only a kind without a text is stored', async () => {
    await open({ version: 1, caveats: ['truncated_results'], sources: [] });
    expect(screen.queryByTestId('next-visit-caveats')).toBeNull();
    for (const line of everyNoteLine)
      expect(screen.queryByText(line)).toBeNull();
  });
});
