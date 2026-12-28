import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { gate } from '../../../test-support/deferred';
import { modelReply } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { leaveWhileRemembering } from '../testSupport/leaveWhileRemembering';
import { Transcript, at } from '../testSupport/savedHistoryDisplayFixture';
import { t } from '../../i18n';

type Fixture = Awaited<ReturnType<typeof leaveWhileRemembering>>;
const stopped = t('conversationInterruption.protected-data');
const searchNotice = t('externalMedicalEvidence.publicSearchUnavailableNotice');
const completeAnswer = `${modelReply}\n\n${searchNotice}`;
const exactBody = { normalizer: (text: string) => text };
const memoryRows = async (db: SqlDatabase) =>
  (await db.execute('SELECT * FROM ordinary_conversation_memory_notes')).rows;

const requestRows = async (database: SqlDatabase) =>
  (
    await database.execute(
      'SELECT id,session_id,session_version,created_at,status,interruption_reason FROM conversation_requests ORDER BY id',
    )
  ).rows;
function visibleAnswer(f: Fixture) {
  const session = f.session();
  return {
    completeBodies: session.messages
      .filter(row => row.role === 'assistant' && !row.incomplete)
      .map(row => row.content),
    incompleteCount: session.messages.filter(
      row => row.role === 'assistant' && row.incomplete,
    ).length,
    failedPrompt: session.messages.some(
      row => row.role === 'user' && row.failed,
    ),
    draft: session.draft,
    stoppedText: screen.queryAllByText(stopped).length,
    answerNodesPresent:
      screen.queryAllByText(completeAnswer, exactBody).length > 0,
  };
}
const expectedVisible = {
  completeBodies: [completeAnswer],
  incompleteCount: 0,
  failedPrompt: false,
  draft: '',
  stoppedText: 0,
  answerNodesPresent: true,
};
function reducedMotion() {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
}
describe.each([APPLE_PROVIDER_ID, 'anthropic-api'])('%s', providerId => {
  beforeEach(reducedMotion);
  test('a lock during the real detached memory write cannot stop an already committed and displayed answer', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-memory-lock-'));
    const path = join(directory, 'history.sqlite');
    const activity = gate();
    let activityEntered = 0;
    let leasesAtLock = 0;
    let callsAtLock = 0;
    let nextId = 0;
    let f: Fixture | undefined;
    try {
      f = await leaveWhileRemembering(providerId, {
        databasePath: path,
        // Keep the real tool-activity flush open, not the answer commit.
        options: fixture => ({
          retention: createConversationSessionRetention({
            openStorage: async () => ({
              ...fixture.storage,
              async appendToolEvent(event) {
                activityEntered++;
                await activity.wait;
                return fixture.storage.appendToolEvent(event);
              },
            }),
            now: () => at(1),
            createId: () => `synthetic-completed-memory-${++nextId}`,
          }),
        }),
        // Actual stock save was started; lock before its pending commit.
        writing: app => {
          leasesAtLock = app.heldLeases();
          callsAtLock = activityEntered;
          app.lock();
        },
      });
      expect(leasesAtLock).toBeGreaterThan(0);
      expect(callsAtLock).toBeGreaterThan(0);
      expect(f.settlements).toHaveLength(1);
      const identities = await f.storage.listCompletionIdentities();
      expect(identities).toHaveLength(1);
      const identity = identities[0]!;
      expect(identity.requestId).toBe(identity.messageId);
      const owner = f.conversations().toolSourceSessionId(f.session().id);
      expect(owner).toBe(identity.sessionId);
      const committed = await f.storage.readCommittedCompletion(identity);
      expect(committed).toBe(completeAnswer);
      const before = await requestRows(f.database);
      expect(before).toMatchObject([
        {
          id: identity.requestId,
          session_id: identity.sessionId,
          session_version: identity.sessionVersion,
          status: 'completed',
          interruption_reason: null,
        },
      ]);
      expect(await f.savedNotes()).toEqual([]);
      expect(await memoryRows(f.database)).toEqual([]);
      const lockedView = visibleAnswer(f);
      const providerCalls = f.model.generate.mock.calls.length;
      expect(providerCalls).toBeGreaterThan(0);
      const lockedActivity = await f.activity();
      await f.happens(f.os.open);
      expect(await f.activity()).toEqual(lockedActivity);
      expect(await memoryRows(f.database)).toEqual([]);
      await f.happens(f.os.unlock);
      await f.happens(activity.release);
      await f.answered();
      expect(await Promise.all(f.settlements)).toEqual([false]);
      expect(await f.savedNotes()).toEqual([]);
      expect(await memoryRows(f.database)).toEqual([]);
      expect(await requestRows(f.database)).toEqual(before);
      expect(await f.storage.listCompletionIdentities()).toEqual(identities);
      expect(f.model.generate.mock.calls).toHaveLength(providerCalls);
      const returnedView = visibleAnswer(f);
      expect(screen.getByText(completeAnswer, exactBody)).toBeVisible();
      await f.close();
      f = undefined;
      reducedMotion();
      const connection = openSqliteTestDatabase(path);
      const storage = createConversationArtifactStorage(connection.database);
      const forbidden = jest.fn(async () => {
        throw Error('Saved display must not reopen inference context');
      });
      const fresh = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          now: () => at(2),
          createId: () => {
            throw Error('Reopen must not allocate another durable owner');
          },
        }),
        restoreSession: forbidden,
        restoreSessionPage: forbidden,
        readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
          async () => storage,
        ),
      });
      let cold: Awaited<ReturnType<typeof render>> | undefined;
      try {
        await prepareBorrowedDatabase(connection.database);
        cold = await render(<Transcript store={fresh} />);
        await act(async () => {
          await fresh.attachExisting(
            identity.sessionId,
            identity.sessionVersion,
            String(before[0]!.created_at),
          );
        });
        expect(cold.getByText(completeAnswer, exactBody)).toBeVisible();
        expect(cold.queryByText(stopped)).toBeNull();
        expect(forbidden).not.toHaveBeenCalled();
        expect(await storage.listCompletionIdentities()).toEqual(identities);
        const reopened = await storage.readCommittedCompletion(identity);
        expect(reopened).toBe(completeAnswer);
        expect(await requestRows(connection.database)).toEqual(before);
        expect(await memoryRows(connection.database)).toEqual([]);
        expect(
          await createManualHistoryRepository(connection.database).list(),
        ).toEqual([]);
      } finally {
        await cold?.unmount();
        fresh.dispose();
        connection.close();
        jest.restoreAllMocks();
      }
      expect({ lockedView, returnedView }).toEqual({
        lockedView: expectedVisible,
        returnedView: expectedVisible,
      });
    } finally {
      activity.release();
      if (f) {
        f.release();
        await f.happens(f.os.comeBack);
        await f.close();
      }
      rmSync(directory, { recursive: true, force: true });
    }
  }, 20000);

  test('a lock before the real terminal answer still presents interruption and writes no ordinary memory', async () => {
    let leasesAtLock = 0;
    const f = await leaveWhileRemembering(providerId, {
      heldAnswer: true,
      answering: app => {
        leasesAtLock = app.heldLeases();
        app.lock();
      },
    });
    try {
      expect(leasesAtLock).toBeGreaterThan(0);
      await f.happens(f.release);
      await f.answered();
      const interrupted = f
        .session()
        .messages.some(
          row =>
            row.role === 'assistant' &&
            row.incomplete &&
            row.interruptionReason === 'protected-data',
        );
      expect(interrupted).toBe(true);
      const node = screen.getByTestId('rag-conversation-incomplete-activity');
      expect(node).toHaveTextContent(stopped);
      expect(await f.storage.listCompletionIdentities()).toEqual([]);
      expect(await f.savedNotes()).toEqual([]);
      expect(await memoryRows(f.database)).toEqual([]);
      await f.happens(f.os.comeBack);
      expect(screen.getByText(stopped)).toBeVisible();
      expect(await f.savedNotes()).toEqual([]);
      expect(f.settlements).toHaveLength(0);
    } finally {
      f.release();
      await f.close();
    }
  });
});
