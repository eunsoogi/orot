import { open } from '../../../storage/officialDatabaseClient';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ToolCall } from '@orot/model-runtime';
import { createAppointmentRepository, type SqlDatabase } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { countedReadonlyOpen } from '../../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import * as secureDatabase from '../../../storage/secureDatabase';
import { createSecureOverviewReader } from '../../../storage/secureOverviewReader';
import { openConversationToolLoadStore } from '../../../storage/testSupport/conversationToolLoadFixture';
import { createProtectedNextAppointmentSource } from '../conversationNextAppointment';
import type { ConversationSessionOptionInput } from '../conversationSessionOptionInput';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createCurrentProtectedOverviewSources } from '../stockProtectedOverviewSources';
import {
  changeSource,
  putMeasuredWorkout,
  seedViewRecords,
  startViewClock,
  viewFixtures,
} from './viewAnswerRecords';
import { forModel, viewReply } from './viewAnswerReplies';
import { viewAnswerDevice } from './viewAnswerDevice';
import { bindLocalProtectedDataGeneration } from '../../../encounterReview/localEncounterProtection';
import { earlierViewResults } from './earlierViewResults';
import { launchFileConversation } from './savedFileConversationFixture';
import type { FileTurnModel } from './selectedFileTurnModels';

/** When a record of the answer changes. Each point follows a passed check. */
export type ChangePoint =
  'read' | 'model answers' | 'next request' | 'save' | 'write';
/** What stands between the app and its database can cut one of them off. */
const direct = <Store extends SqlDatabase>(opened: Store) => opened;
type Step = { readonly tool: string; readonly view: string };

/** The app's own Conversation session, service, deletion check, protected
 * Overview reader and storage over one migrated database file. Only opening
 * the encrypted file, the model and the native modules are synthetic. */
export async function viewConversation(
  kind: FileTurnModel,
  /** Whether the person already has a result of each kind that AI wrote. */
  {
    earlierResults = false,
    connect = direct,
    session,
  }: {
    earlierResults?: boolean;
    connect?: typeof direct;
    /** What the app adds to its session options. */
    session?: () => Partial<ConversationSessionOptionInput>;
  } = {},
) {
  startViewClock();
  const device = viewAnswerDevice();
  const store = await openConversationToolLoadStore();
  const { f, records } = store;
  const database = connect(store.database);
  const appointments = createAppointmentRepository(records, database);
  const { count: glance, open: openGlance } = countedReadonlyOpen(f.filename);
  jest.mocked(open).mockImplementation(() => openGlance() as never);
  const isCurrent = (value: unknown) => value === database;
  jest.mocked(secureDatabase.openLocalStorage).mockResolvedValue(records);
  jest
    .mocked(secureDatabase.openLocalAgentMemoryDatabase)
    .mockResolvedValue(database);
  jest
    .mocked(secureDatabase.isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(isCurrent);
  Object.assign(
    secureDatabase.readIsolatedOverview,
    createSecureOverviewReader(
      async () => {},
      () => database,
      async () => 'synthetic-key',
      'synthetic.sqlite',
    ),
  );
  jest
    .mocked(secureDatabase.openLocalAppointmentRepository)
    .mockResolvedValue(appointments as never);
  await seedViewRecords(records);
  const earlier = earlierResults
    ? await earlierViewResults(database, records)
    : undefined;

  let step: Step | undefined;
  let change: { at: ChangePoint; run: () => Promise<unknown> } | undefined;
  let requests: () => number = () => 0;
  let sentAtChange = 0;
  const at = async (point: ChangePoint) => {
    if (change?.at !== point) return;
    const { run } = change;
    change = undefined;
    await run();
    sentAtChange = requests();
  };
  const changeView = (view: string, how: 'delete' | 'edit') =>
    earlier?.changes(view)
      ? earlier.change(view, how)
      : changeSource(records, view, how);
  let called = false;
  const launch = async () => {
    const registry = new LocalEvidenceReferenceRegistry();
    const turn = await launchFileConversation(
      kind,
      database,
      {
        registry,
        async onRequest() {
          if (called) await at('model answers');
          else if (step) await at('read');
        },
        reply(index) {
          const request = turn.requests[index]!;
          if (step && !called && turn.toolNames[index]!.includes(step.tool)) {
            called = true;
            const { arguments: extra, view: name } = viewFixtures[step.view]!;
            return {
              id: 'call-' + index,
              name: step.tool,
              arguments: forModel(kind, {
                ...(step.tool !== 'local-health-context'
                  ? { query: 'synthetic' }
                  : {}),
                view: name ?? step.view,
                ...extra,
              }),
            } as ToolCall;
          }
          const ids = [...request.matchAll(/evidenceIds\\*":\[([^\]]*)\]/gu)]
            .at(-1)?.[1]!
            .match(/e\d+/gu);
          return viewReply(ids?.slice(0, 1) ?? [], step?.view);
        },
        async ragRunner(options, invocation) {
          const { workflow } = options;
          const outcome = await runRagConversationTurn(
            {
              ...options,
              workflow: {
                ...workflow,
                async revalidateEvidence(references, signal) {
                  const valid = await workflow.revalidateEvidence(
                    references,
                    signal,
                  );
                  if (valid && references.length) await at('next request');
                  return valid;
                },
              },
            },
            invocation,
          );
          await at('save');
          return outcome;
        },
        ...earlier?.hooks,
        session,
      },
      {
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        ...createCurrentProtectedOverviewSources(database),
        nextAppointmentSource: {
          ...createProtectedNextAppointmentSource(() => true),
          list: () => appointments.list(),
        },
        ...earlier?.sources(() => turn.data),
      },
    );
    // The app's own check of the device, instead of the one of a file turn.
    jest.mocked(bindLocalProtectedDataGeneration).mockRestore();
    await earlier?.save(turn, registry);
    requests = () => turn.requests.length;
    const { append } = turn.storage;
    jest.spyOn(turn.storage, 'append').mockImplementation(async (...args) => {
      await at('write');
      return append(...args);
    });
    return {
      ...turn,
      registry,
      /** The cited original as the app reads it now, or why it cannot. */
      readCited: async (reference: EvidenceReference) =>
        (await registry.readSource(reference, new AbortController().signal))
          .status,
      /** What a press on the source opens, and the content that it shows. */
      async press(reference: EvidenceReference) {
        const { signal } = new AbortController();
        const opened = await registry.readSource(
          reference,
          signal,
          'saved-source',
        );
        return opened.status === 'available'
          ? JSON.stringify(opened.document)
          : opened.status;
      },
      /** The composer's send, for a question the model answers from a view. */
      async askView(next?: Step) {
        if (next && !viewFixtures[next.view])
          throw new Error(`No fixture for the view ${next.view}.`);
        if (next?.view === 'workout_heart_rate')
          await putMeasuredWorkout(records);
        step = next;
        called = false;
        const first = turn.requests.length;
        await turn.askText('What does this view say?');
        step = undefined;
        return { read: called, requests: turn.requests.slice(first) };
      },
    };
  };
  return {
    database,
    records,
    device,
    /** The read-only At a Glance connections, and the reads made through them. */
    glance,
    launch,
    /** Deletes or edits what one view shows. */
    changeView,
    /** The same when the turn reaches a point. */
    changeAt(point: ChangePoint, view: string, how: 'delete' | 'edit') {
      change = { at: point, run: () => changeView(view, how) };
    },
    /** Any other change when the turn reaches a point. */
    runAt(point: ChangePoint, run: () => Promise<unknown>) {
      change = { at: point, run };
    },
    /** The model requests that started after the change; none if it did not run. */
    sentAfterChange: () => (change ? undefined : requests() - sentAtChange),
    async close() {
      await f.close();
      device.restore();
      jest.useRealTimers();
    },
  };
}
