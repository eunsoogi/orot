import { createManualHistoryRepository } from '@orot/storage';
import { openLiveSaveCall, type LiveSaveCall } from './openLiveSaveCall';
import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { conversationTreatmentOwnership } from '../../ragConversation/conversationTreatmentOwnership';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { setupHeardCallAnswers } from '../../storage/heardCallAnswerStore';
import {
  createConversationChangeWrites,
  type ConversationChangeWrites,
} from '../../aiFeatures/integration/conversationChangeWrites';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { readConversationChanges } from '../../storage/conversationChangeLines';
import { installFirstWriteSchema } from '../../storage/firstWriteSchema';
import { callRequestId } from '../liveSaveAdmission';

type Write = ConversationChangeWrites['changeMemoriesAndRecords'];
type Database = Awaited<ReturnType<typeof healthContextFixture>>['database'];

/** A call in a new conversation, over a real test database and the shipping
 * session lease. Nothing is stored for it before the call. */
export async function liveSpokenSaveCall(
  run: (
    call: LiveSaveCall & {
      readonly database: Database;
      readonly storage: ReturnType<typeof createConversationArtifactStorage>;
      /** Every entry this database keeps of the user's words. */
      saved(): Promise<{ id: string; text: string }[]>;
      /** The call model proposes one change; what it leaves out is empty. */
      change(
        fields: Partial<ProposedChangeFields>,
        challenge: string,
      ): Promise<void>;
      /** The status lines that the text of the call shows. */
      lines(): Promise<string[]>;
      /** Open another conversation, as the History list does. */
      openAnotherConversation(): void;
      /** Every attempt to write, whether or not it committed. */
      readonly writes: Parameters<Write>[1][];
      loseNextReceipt(): void;
      /** Put something around the next write that reaches the database. */
      interruptNextWrite(around: (write: Write) => Write): void;
      /** Give the stored conversation a new version, as deleting it does. */
      expireSession(): Promise<unknown>;
      /** The same, and the open conversation also takes the new lease. */
      renewLease(): Promise<unknown>;
    },
  ) => Promise<void>,
  policy?: Parameters<typeof openLiveSaveCall>[0]['policy'],
) {
  const fixture = await healthContextFixture();
  const { database } = fixture;
  const storage = createConversationArtifactStorage(database);
  // The app's startup installs this before any call.
  await storage.currentGeneration();
  await database.transaction(setupHeardCallAnswers);
  await database.transaction(installFirstWriteSchema);
  const changes = createConversationChangeWrites(database);
  const history = createManualHistoryRepository(database);
  mockDevice.keychain.clear();
  mockDevice.database = database;
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => 'synthetic-call-session',
    now: () => '2026-01-01T00:00:00.000Z',
  });
  const writes: Parameters<Write>[1][] = [];
  let around: (write: Write) => Write = write => write;
  let activeId = 1;
  let renewed = 0;
  const lease = <T extends { id: string; version: number } | null>(held: T) =>
    held && { ...held, version: held.version + renewed };
  const expireSession = () =>
    database.execute(
      'UPDATE conversation_artifact_sessions SET version=version+1',
    );
  const leased = {
    ...retention,
    activeLease: (id: number) => lease(retention.activeLease(id)),
    beginSession: async (id: number, signal: AbortSignal) =>
      renewed
        ? lease(retention.activeLease(id))
        : retention.beginSession(id, signal),
  };
  const snapshot = () => ({ activeId, sessions: [{ id: 1, messages: [] }] });
  type Options = Parameters<typeof conversationTreatmentOwnership>;
  const store = {
    getSnapshot: snapshot,
    photoDrafts: { get: () => ({ status: 'empty' }) },
    savedReportLease: leased.activeLease,
    subscribe: () => () => {},
    treatment: conversationTreatmentOwnership(
      { retention: leased } as unknown as Options[0],
      snapshot as unknown as Options[1],
    ),
  } as unknown as ConversationSessions;
  const saved = async () =>
    (await history.list()).map(entry => ({
      id: entry.id,
      text: entry.details ?? '',
    }));
  try {
    await openLiveSaveCall(
      {
        store,
        policy,
        data: {
          openConversationArtifactStorage: async () => storage,
          ...changes,
          async changeMemoriesAndRecords(source, proposed) {
            writes.push(proposed);
            const write = around(changes.changeMemoriesAndRecords);
            around = next => next;
            return write(source, proposed);
          },
        },
      },
      call =>
        run({
          ...call,
          database,
          storage,
          saved,
          writes,
          expireSession,
          renewLease() {
            renewed += 1;
            return expireSession();
          },
          loseNextReceipt() {
            around =
              write =>
              async (...change) => {
                await write(...change);
                throw new Error('Synthetic loss after the commit');
              };
          },
          interruptNextWrite(next) {
            around = next;
          },
          change: (fields, challenge) =>
            call.ask(
              conversationToolIds.changes,
              {
                action: 'save',
                item: 'memory',
                target: '',
                from: '',
                text: fields.from ?? '',
                ...fields,
              },
              challenge,
            ),
          async lines() {
            const id = callRequestId(call.callId);
            const lines = await readConversationChanges(database, [id]);
            return (lines.get(id) ?? []).map(
              ({ item, action, state, reason }) =>
                [item, action, state, reason].filter(Boolean).join(' '),
            );
          },
          openAnotherConversation() {
            activeId = 2;
          },
        }),
    );
  } finally {
    fixture.close();
  }
}
