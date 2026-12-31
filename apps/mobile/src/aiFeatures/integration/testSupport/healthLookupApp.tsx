import './remoteConversationKeychain';
import '../../../../test-support/mocks/conversationExecution';
import {
  act,
  configure,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../../../ragConversation/ConversationSessionsContext';
import * as sessions from '../../../ragConversation/conversationSessions';
import { entryIntentSender } from '../../../ragConversation/entryIntentSender';
import { eraseEarlierRetiredAgentMemories } from '../../../storage/agentMemoryTextErasure';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { installFirstWriteSchema } from '../../../storage/firstWriteSchema';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import * as starts from '../../../storage/conversationSessionStarts';
import { installEarlierToolPeriodInserts } from '../../../storage/testSupport/earlierToolPeriodInserts';
import { serializeTransactions } from '../../../storage/testSupport/serializeTransactions';
import * as coldServices from '../coldConversationServices';
import { currentModelOwner } from './currentModelOwner';
import {
  lookupScript,
  withoutRunNames,
  type Lookup,
} from './healthLookupScript';
import {
  conversationServices,
  selectSyntheticModel,
  type SelectableModel,
} from './closedAnswerRoutes';

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: true; force: true }): void;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
const { tmpdir } = require('node:os') as { tmpdir(): string };

// Every case opens a real database file several times on a busy runner.
configure({ asyncUtilTimeout: 8000 });

export const lookupQuestion = '이 기간 기록이 어땠나요?';
export const continueButton = () =>
  screen.queryByTestId('conversation-earlier-continue');

type Store = ReturnType<typeof createConversationArtifactStorage>;
const createCold = coldServices.createColdConversationServices;

/** The app's own conversation services, session options, screen and startup
 * over one database file that a new process opens again. Only the endpoint of
 * the selected model is synthetic. */
export async function healthLookupApp(model: SelectableModel, lookup: Lookup) {
  // The app in front, as while the person types and taps Continue.
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const directory = mkdtempSync(join(tmpdir(), 'orot-health-lookup-'));
  const path = join(directory, 'synthetic.sqlite');
  let connection = await openMigratedConnection(
    createHealthEvidenceTestDatabase(path),
  );
  /** Both what the first migrated launch and every later one do. */
  const start = async () => {
    const db = connection.database;
    serializeTransactions(db);
    const repository = createRecordRepository(db);
    await completeCanonicalLocalStorageSetup(db, repository, () => true);
    const storage: Store = createConversationArtifactStorage(db);
    await storage.currentGeneration();
    // The setup leaves this part out for a database without an owner.
    await db.transaction(installFirstWriteSchema);
    await eraseEarlierRetiredAgentMemories(db);
    await storage.interruptRecoveredRequests();
    return { db, repository, storage };
  };
  let live = await start();
  let approved = true;
  const consent = {
    authorize: async (
      _request: OutboundProcessingRequest,
    ): ReturnType<ExecutionConsentPort['authorize']> =>
      approved ? ('authorized' as const) : ('renewal_required' as const),
    isAuthorizationCurrent: () => approved,
    subscribeAuthorizationInvalidation: () => () => {},
  };
  jest
    .spyOn(coldServices, 'createColdConversationServices')
    .mockImplementation(dependencies =>
      createCold(dependencies, async () => live.db),
    );

  const script = lookupScript(lookup);
  const { bodies, restore, selection } = await selectSyntheticModel(
    model,
    script.reply,
  );

  const selected = {
    providerId: selection.providerId,
    modelId: selection.modelId,
  };
  /** One run of the app over what the file holds. */
  const launch = async () => {
    const services = conversationServices(live as never, {}, consent);
    const options = services.conversationSessionOptions();
    const store = sessions.createConversationSessions(options);
    await store.synchronizeModel();
    const ask = async (question: string, observed: object = {}) => {
      const { activeId } = store.getSnapshot();
      const sender: typeof services.sendRagMessage = (
        text,
        history,
        signal,
        observer,
        entry,
      ) =>
        services.sendRagMessage(
          text,
          history,
          signal,
          {
            ...observer,
            suppressContextualOpening: true,
            // The proof of the selected model that the app's screen adds.
            templateProposalOwner: currentModelOwner(selected),
            expectedConversationModel: { ...selected, isCurrent: () => true },
            ...observed,
          },
          entry,
        );
      store.setDraft(activeId, question);
      await act(() =>
        store.send(
          activeId,
          entryIntentSender(store, activeId, sender, 'composer'),
        ),
      );
    };
    return { services, options, store, ask };
  };
  type App = Awaited<ReturnType<typeof launch>>;

  const count = async (table: string) =>
    Number(
      (await live.db.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n,
    );
  return {
    get db() {
      return live.db;
    },
    get repository() {
      return live.repository;
    },
    launch,
    count,
    /** The person withdraws the consent to send records to the model. */
    withdrawConsent() {
      approved = false;
    },
    consent,
    model: script,
    bodies,
    /** The model requests after a point, without the names of this one run. */
    sentSince: (from: number) => bodies.slice(from).map(withoutRunNames),
    /** The app pauses the question after its lookup, before the next request,
     * and never hears from the person again, unless the person goes on at once. */
    async askAndStop(app: App, onPaused = () => false) {
      let pause = () => {};
      script.beforeLookup(() => pause());
      await app.ask(lookupQuestion, {
        onWorkflowPauseController(request: () => void) {
          pause = request;
        },
        openWorkflowContinuation: live.storage.openWorkflowContinuation,
        onWorkflowPaused: async () => onPaused(),
      });
      expect(script.looked()).toBe(true);
    },
    /** A new process over the same file. With `earlierBuild`, the app that wrote
     * the file was the build before this one. */
    async restart(earlierBuild = false) {
      if (earlierBuild) await installEarlierToolPeriodInserts(live.db);
      connection.close();
      connection = createHealthEvidenceTestDatabase(path);
      live = await start();
      starts.conversationProcess.id += '+';
      const { rows } = await live.db.execute(
        'SELECT session_id FROM conversation_requests ORDER BY rowid DESC LIMIT 1',
      );
      await live.db.transaction(tx =>
        starts.startConversationSession(tx, String(rows[0]!.session_id)),
      );
    },
    /** Whether the check behind the button lets the request go on. */
    async ready(app: App) {
      const [row] = (
        await live.db.execute(
          'SELECT id, session_id, session_version FROM conversation_requests ORDER BY rowid DESC LIMIT 1',
        )
      ).rows;
      const ready = await app.options.coldResume!.readyToContinue(
        {
          requestId: String(row!.id),
          sessionId: String(row!.session_id),
          sessionVersion: Number(row!.session_version),
        },
        new AbortController().signal,
      );
      return Boolean(ready);
    },
    /** The whole Conversation screen of a started app. */
    async show(app: App) {
      const isCurrent = () => true;
      const entry = Object.assign(isCurrent, {
        route: { isCurrent, subscribe: () => () => {} },
      });
      jest
        .spyOn(sessions, 'createConversationSessions')
        .mockReturnValueOnce(app.store);
      const view = await render(
        <ConversationSessionsProvider options={app.options}>
          <ConversationScreen
            isEntryCurrent={entry}
            onBack={() => {}}
            onOpenSource={() => {}}
            onSend={app.services.sendRagMessage}
          />
        </ConversationSessionsProvider>,
      );
      await waitFor(() =>
        expect(screen.getAllByText(lookupQuestion)).toHaveLength(1),
      );
      return view;
    },
    close() {
      restore();
      AppState.currentState = phase;
      jest.restoreAllMocks();
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
export type HealthLookupApp = Awaited<ReturnType<typeof healthLookupApp>>;
