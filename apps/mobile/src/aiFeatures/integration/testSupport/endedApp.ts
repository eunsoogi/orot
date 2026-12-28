import type { SqlDatabase } from '@orot/storage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionAdapter } from '../../../ragConversation/conversationExecutionLease';
import type { OrdinaryConversationMemoryPort } from '../../../ragConversation/ordinaryConversationMemoryTask';
import { ordinaryMemoryEnrollmentFixture } from '../../../ragConversation/testSupport/ordinaryMemoryPlanFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import * as fence from '../../../storage/conversationRequestFence';
import { installFirstWriteSchema } from '../../../storage/firstWriteSchema';
import * as starts from '../../../storage/conversationSessionStarts';
import { aliasProtectedReadEpoch } from '../../../storage/protectedReadEpoch';
import { createColdConversationServices } from '../coldConversationServices';
import type { AiFeatureLocalData } from '../localData';
import * as service from '../ragConversationService';
import { currentModelOwner } from './currentModelOwner';
import { saveData, storedRequests } from './endedAppStorage';
import type { FileTurnModel } from './selectedFileTurnModels';
import { viewConversation } from './viewAnswerFixture';

type Dependencies = Parameters<typeof service.createRagConversationService>[0];
type Listener = Parameters<ConversationExecutionAdapter['subscribe']>[0];
type Changed<Ports> = { -readonly [Name in keyof Ports]?: Ports[Name] };
const never = () => new Promise<never>(() => {});
const { createRagConversationService } = service;

/** An app over one database file that iOS or the person can end at any moment.
 * The ended process never reaches storage or a model again, as after a real
 * end; the next launch reads what is in the file. Nothing real is stopped. */
export async function endedApp(
  kind: FileTurnModel,
  { earlierResults = false, automaticMemory = false } = {},
) {
  let running = true;
  let dependencies!: Dependencies;
  /** What changed in the next app, such as another selected model. */
  const now: Changed<Dependencies> = {};
  const current = <Key extends keyof Dependencies>(name: Key) =>
    now[name] ?? dependencies[name];
  let ordinaryMemory: OrdinaryConversationMemoryPort | undefined;
  const c = await viewConversation(kind, {
    earlierResults,
    session: () => ({
      selectedAi: () => current('selectedAi')(),
      coldResume: createColdConversationServices(
        new Proxy(dependencies, { get: (_, name) => current(name as never) }),
        async () => c.database,
        ordinaryMemory,
      ),
      ordinaryMemory,
    }),
    connect(opened) {
      const own = new Proxy(opened, {
        get(target, name) {
          const value = Reflect.get(target, name);
          return running || typeof value !== 'function' ? value : never;
        },
      });
      aliasProtectedReadEpoch(opened, own);
      return own;
    },
  });
  const database: SqlDatabase = c.database;
  // The app creates its tables before the first launch can ask anything.
  await database.transaction(installFirstWriteSchema);
  if (automaticMemory) {
    const allowed = await ordinaryMemoryEnrollmentFixture(database, 'enrolled');
    ordinaryMemory = {
      capture: allowed.capture,
      save: jest.fn(async () => true),
    };
  }
  const listeners = new Set<Listener>();
  const leases = new Set<string>();
  let phase: 'active' | 'background' = 'active';
  const emit = (event: Parameters<Listener>[0]) => {
    for (const listener of [...listeners]) listener(event);
  };
  const execution: ConversationExecutionAdapter = {
    bridgeAvailable: true,
    currentPhase: () => phase,
    begin: async id => Boolean(leases.add(id)),
    end: id => {
      leases.delete(id);
    },
    isActive: async id => leases.has(id),
    protectedDataAvailable: async () => true,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  jest.mocked(conversationExecutionNative).mockReturnValue(execution);
  /** Runs once, when a question is ready to go to the model. */
  let beforeFirstRequest: (() => void) | undefined;
  jest
    .spyOn(service, 'createRagConversationService')
    .mockImplementation(given => {
      dependencies = given;
      const send = createRagConversationService(given);
      return async (question, history, signal, observer, entry) => {
        const { provider, modelId } = await given.selectedAi();
        const model = { providerId: provider.id, modelId };
        return send(
          question,
          history,
          signal,
          {
            ...observer,
            // The proof of the selected model that the app's screen adds.
            templateProposalOwner: currentModelOwner(model),
            expectedConversationModel: { ...model, isCurrent: () => true },
            onWorkflowPauseController(pause) {
              observer?.onWorkflowPauseController?.(pause);
              const run = beforeFirstRequest;
              beforeFirstRequest = undefined;
              run?.();
            },
          },
          entry,
        );
      };
    });
  const turns = () => new Promise<void>(resolve => setTimeout(resolve, 20));
  let markEnded = () => {};
  let ended = new Promise<void>(resolve => {
    markEnded = resolve;
  });
  const end = () => {
    running = false;
    listeners.clear();
    leases.clear();
    markEnded();
    return never();
  };
  /** Local data of the next app that differs. */
  const local: Changed<AiFeatureLocalData> = {};
  const launched: { dispose(): void }[] = [];
  const launch = async () => {
    // Time passes between two starts, while the test's date stands still.
    jest.setSystemTime(Date.now() + 1000);
    const app = await c.launch();
    launched.push(app.store);
    Object.assign(app.data, saveData(database), local);
    return {
      ...app,
      askText(...asked: Parameters<typeof app.askText>) {
        jest.setSystemTime(Date.now() + 1000);
        return app.askText(...asked);
      },
    };
  };
  /** The person leaves the app and iOS warns before the first request. */
  const pauseBeforeFirstRequest = () => {
    beforeFirstRequest = () => {
      phase = 'background';
      emit({ kind: 'phase' });
      for (const requestId of [...leases])
        emit({ kind: 'pause-requested', requestId });
    };
  };
  return {
    ...c,
    launch,
    now,
    local,
    pauseBeforeFirstRequest,
    execution,
    /** The person leaves the app while it works. */
    leave() {
      phase = 'background';
      emit({ kind: 'phase' });
    },
    comeBack() {
      phase = 'active';
      emit({ kind: 'phase' });
      emit({ kind: 'foreground' });
    },
    /** The last seconds in the background: iOS warns before it takes the lease. */
    warn() {
      for (const requestId of [...leases])
        emit({ kind: 'pause-requested', requestId });
    },
    /** iOS takes the lease back. */
    expire() {
      for (const requestId of [...leases]) emit({ kind: 'expired', requestId });
    },
    /** Never resolves: nothing after it runs in the ended process. */
    end,
    /** Ends the app after the point is saved, before the request is stopped. */
    endBeforeStopIsStored() {
      jest
        .spyOn(fence, 'fenceConversationRequest')
        .mockImplementationOnce(() => end());
    },
    ended: () => ended,
    /** A new process over the same file. */
    async restart(between = async () => {}) {
      await turns();
      running = true;
      ended = new Promise<void>(resolve => {
        markEnded = resolve;
      });
      phase = 'active';
      // The startup recovery runs once for each database handle of a process.
      await createConversationArtifactStorage({
        execute: (...args) => database.execute(...args),
        transaction: (...args) => database.transaction(...args),
      }).interruptRecoveredRequests();
      jest.setSystemTime(Date.now() + 1000);
      // A new process uses the conversation of the last question again.
      starts.conversationProcess.id += '+';
      const { rows } = await database.execute(
        'SELECT session_id FROM conversation_requests ORDER BY rowid DESC LIMIT 1',
      );
      const last = rows[0]?.session_id;
      if (typeof last === 'string')
        await database.transaction(tx =>
          starts.startConversationSession(tx, last),
        );
      await between();
      const app = await launch();
      return { app, cold: app.options.coldResume! };
    },
    /** The next app selects another model and then the first one again, so what
     * came before belongs to an earlier conversation. */
    async selectAnotherModelAndBack() {
      const { selection } = await dependencies.selectedAi();
      const storage = createConversationArtifactStorage(database);
      for (const [index, model] of [
        { providerId: 'synthetic-other', modelId: 'other' },
        selection,
      ].entries())
        await storage.continuousSession(
          model,
          `synthetic-later-${index}`,
          new Date().toISOString(),
          new AbortController().signal,
        );
    },
    dependencies: () => dependencies,
    ...storedRequests(database),
    /** What the apps left running ends here, not after the test. */
    async close() {
      for (const store of launched) store.dispose();
      await turns();
      await c.close();
    },
  };
}
