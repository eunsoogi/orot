import { NativeModules } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import App from '../App';
import { defaultReminderAppointmentLoader } from '../src/appointmentReminders/AppointmentReminderContext';
import { commitHealthKitChanges } from '../src/healthkit/commitHealthKitChanges';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import * as AppAi from '../src/routes/AppConversationScene';
import { visitHealthFixture } from '../src/agent/visitQuestions/testing/healthContextFixture';
import { createAiFeatureServices } from '../src/aiFeatures/integration/featureServices';
import { consent } from '../src/aiFeatures/integration/featureServiceFixtures';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../src/aiFeatures/integration/savedVisitQuestions';
import type { AiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { defaultVisitQuestionRouteOperations } from '../src/aiFeatures/integration/visitQuestionsRouteOperations';
import { createLocalHealthEvidenceRepository } from '../src/healthEvidence/localEvidenceRepository';
import { captureOverviewAppState } from '../src/routes/overview/testSupport/overviewHeartForegroundFixture';
import {
  fixture,
  upcoming,
} from '../src/routes/overview/testSupport/overviewVisitContinuityFixture';
import { setOverviewRefocusReader } from '../test-helpers/overviewRefocusMocks';
import { fixture as chartFixture } from '../src/storage/testSupport/overviewRefocusSqliteFixture';

export type VisitMode = 'saved' | 'generated';

/** An observation outside every cited period (synthetic). */
export const unrelatedObservationId = 'synthetic-unrelated-2012';

/** Mount the stock App on real SQLite rows with one Visit, saved or
 * generated. `afterPrepare` runs inside generation; `periodCitation` makes
 * every generated question cite the synthetic health period (of `topic`)
 * instead. */
export async function mountVisitDeletionScope(
  mode: VisitMode,
  options: {
    readonly afterPrepare?: (remove: (id: string) => Promise<void>) => unknown;
    readonly periodCitation?: boolean;
    readonly topic?: 'measurements' | 'medications';
    /** Runs once, right after the first saved question list read. */
    readonly duringFirstRead?: (
      remove: (id: string) => Promise<void>,
    ) => unknown;
    /** Runs right after every saved question list read. */
    readonly duringEveryRead?: () => unknown;
    /** A record deleted during the first read whose commit is announced only
     * when the loader's result is ready, before the card publishes it. */
    readonly announcedAfterFirstRead?: string;
    /** Runs after the saved Visit is stored; may rewrite its questions and
     * supply the local AI data the saved read restores them with. */
    readonly afterSave?: (
      f: Awaited<ReturnType<typeof visitHealthFixture>>,
    ) => Promise<AiFeatureLocalData | undefined>;
  } = {},
) {
  const chart = await chartFixture();
  setOverviewRefocusReader(chart.read);
  const app = captureOverviewAppState();
  const generated = await fixture();
  const saved = await visitHealthFixture(options.topic);
  await saved.records.put('health_observation', {
    ...saved.observation,
    id: unrelatedObservationId,
    effectiveAt: '2012-01-01T00:00:00Z',
  });
  const remove = async (id: string) => {
    expect(await saved.records.get('health_observation', id)).not.toBeNull();
    const deleted = await commitHealthKitChanges(saved.records, async writer =>
      Number(await writer.delete('health_observation', id)),
    );
    expect(deleted).toBe(1);
  };
  const oldModule = NativeModules.ConversationExecutionModule;
  const execution = jest.requireActual<
    typeof import('../src/ragConversation/conversationExecutionNative')
  >('../src/ragConversation/conversationExecutionNative');
  jest
    .mocked(conversationExecutionNative)
    .mockImplementation(execution.conversationExecutionNative);
  NativeModules.ConversationExecutionModule = {
    begin: async () => true,
    end: jest.fn(),
    isActive: async () => true,
    protectedDataAvailable: generated.confirmProtection,
    overviewSceneReadiness: jest.fn(async () => 'ready'),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  const appointment = mode === 'saved' ? saved.prepared.appointment : upcoming;
  const appointments = createAppointmentStore([appointment]);
  jest
    .mocked(defaultReminderAppointmentLoader)
    .mockResolvedValue(appointments.repository);
  // Commit a deletion while the first saved read runs, and announce it only
  // as that read completes. Display reads only the saved rows, so the
  // deletion starts from that read.
  let announce: (() => void) | undefined;
  const deleteAnnounced = async () => {
    const id = options.announcedAfterFirstRead;
    if (!id || announce) return;
    const held = new Promise<void>(resolve => (announce = resolve));
    let written!: () => void;
    const committed = new Promise<void>(resolve => (written = resolve));
    commitHealthKitChanges(
      {
        transaction: async work => {
          const value = await saved.records.transaction(work);
          written();
          await held;
          return value;
        },
      },
      async writer => Number(await writer.delete('health_observation', id)),
    ).catch(() => undefined);
    await committed;
  };
  // Saved question rows read while loading (list, single row).
  const questionRows = { list: 0, get: 0 };
  const records: typeof saved.records = {
    ...saved.records,
    list: async kind => {
      const rows = await saved.records.list(kind);
      if (kind === 'visit_question') await options.duringEveryRead?.();
      if (kind === 'visit_question' && questionRows.list++ === 0) {
        await options.duringFirstRead?.(remove);
        await deleteAnnounced();
      }
      return rows;
    },
    get: (kind, id) => {
      if (kind === 'visit_question') questionRows.get++;
      return saved.records.get(kind, id);
    },
  };
  let data: AiFeatureLocalData | undefined;
  const readSaved = jest.fn((appointmentId: string) => {
    const ready = loadSavedVisitQuestionState({
      data,
      appointmentId,
      records,
      sourceReader: createLocalHealthEvidenceRepository(saved.database),
      readHealthContext: saved.read,
      registry: new LocalEvidenceReferenceRegistry(),
    });
    ready.then(
      () => announce?.(),
      () => announce?.(),
    );
    return ready;
  });
  const readAppointment = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
    .mockImplementation(async (_now, id) =>
      id === appointment.id ? appointment : null,
    );
  type TurnInput = Parameters<
    NonNullable<
      ReturnType<typeof createAiFeatureServices>['prepareVisitQuestionTurn']
    >
  >[0];
  const actual = AppAi.useAppAiServices;
  const services = {
    ...createAiFeatureServices(consent, {}),
    loadSavedVisitQuestions: readSaved,
    conversationSessionOptions: () => generated.sessionOptions,
    prepareVisitQuestionTurn: async (input: TurnInput) => {
      const outcome = await generated.prepare(
        input.question,
        [],
        input.signal,
        input.observer,
        input.context,
      );
      await options.afterPrepare?.(remove);
      if (!options.periodCitation || outcome.status !== 'answer')
        return outcome;
      const visit = outcome.visitQuestions!;
      return {
        ...outcome,
        visitQuestions: {
          ...visit,
          validateSource: (reference: typeof saved.item) =>
            saved.prepared.revalidateEvidence([reference]),
          review: {
            ...visit.review,
            items: visit.review.items.map(item => ({
              ...item,
              question: { ...item.question, citations: [saved.item] },
            })),
          },
        },
      };
    },
  };
  const supply = jest
    .spyOn(AppAi, 'useAppAiServices')
    .mockImplementation(dependencies => ({
      ...actual(dependencies),
      services,
    }));
  if (mode === 'saved') await saved.save();
  data = await options.afterSave?.(saved);
  const view = await render(<App loadRecordings={async () => []} />);
  const body = () =>
    mode === 'saved'
      ? screen.queryByText(saved.question.questionText)
      : screen.queryByTestId('inline-visit-select-0');
  // Display-path reads and checks that an ordinary return must not repeat.
  const reads = () => ({
    saved: readSaved.mock.calls.length,
    questionList: questionRows.list,
    questionRow: questionRows.get,
    citationChecks: generated.sourceValid.mock.calls.length,
    appointment: readAppointment.mock.calls.length,
    appointmentList: appointments.list.mock.calls.length,
  });
  return {
    app,
    generated,
    saved,
    remove,
    body,
    reads,
    async close() {
      await view.unmount();
      NativeModules.ConversationExecutionModule = oldModule;
      supply.mockRestore();
      readAppointment.mockRestore();
      generated.close();
      saved.close();
      app.restore();
      chart.close();
    },
  };
}
