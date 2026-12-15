import '../testSupport/remoteConversationKeychain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { createConversationTurnRetention } from '../../../ragConversation/conversationTurnRetention';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import * as coldServices from '../coldConversationServices';
import { withPromptSessionConnections } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  connectTextVendor,
  syntheticConversation,
  reply,
  summaryText,
  postText,
} from '../testSupport/remoteConversationHttp';

afterEach(() => jest.restoreAllMocks());

const vendor = apiKeyProviders[0]!;
const identity = {
  requestId: 'pending',
  sessionId: 'synthetic-session',
  sessionVersion: 0,
};
const createdAt = '2026-12-01T00:30:00.000Z';

test.each([
  'verbatim',
  'compacted',
  'delete-prefix',
  'delete-tail',
  'credential',
  'reselect',
])(
  'cold continuation restores only its original remote input (%s)',
  async mode => {
    const full = mode === 'verbatim';
    await connectTextVendor(vendor, full ? 32768 : 640);
    await withPromptSessionConnections(
      async (_, target, db) => {
        await target.storage.startRequest({
          id: identity.requestId,
          sessionId: identity.sessionId,
          sessionVersion: 0,
          question: '고마워요.',
          createdAt,
        });
        let pause = () => {};
        const live = syntheticConversation(
          target,
          full ? [] : [reply(vendor, summaryText)],
          {
            authorize: async request => {
              if (request.payload.responseFormat) pause();
              return 'authorized';
            },
          },
        );
        await live.send({
          retentionRequestId: identity.requestId,
          onWorkflowPauseController: request => {
            pause = request;
          },
          onWorkflowPaused: async () => false,
          openWorkflowContinuation: target.storage.openWorkflowContinuation,
        });
        const saved =
          await createConversationColdResumeStorage(db).open(identity);
        expect(live.requests).toHaveLength(full ? 0 : 1);
        expect(saved?.reconstruction.completion).toMatchObject({
          version: 3,
          remoteDialogue: { covered: full ? 0 : 16 },
        });
      },
      async (target, db) => {
        // Use the real cold factory with the reopened synthetic database.
        const factory = coldServices.createColdConversationServices;
        jest
          .spyOn(coldServices, 'createColdConversationServices')
          .mockImplementationOnce(dependencies =>
            factory(dependencies, async () => db),
          );
        const { storage, session } = target;
        if (mode === 'delete-prefix' || mode === 'delete-tail')
          await db.execute('DELETE FROM conversation_artifacts WHERE id=?', [
            mode === 'delete-prefix' ? 'turn-1' : 'turn-20',
          ]);
        if (mode === 'credential')
          await apiKeyCredentialStore(vendor).saveKey('synthetic-changed-key');
        if (mode === 'reselect')
          await storage.selectPromptRoute(
            {
              sessionId: session.id,
              version: session.version,
              routeKey: 'different',
            },
            new AbortController().signal,
          );
        const cold = syntheticConversation(target, [reply(vendor)]);
        const retained = createConversationTurnRetention({
          storage,
          sessionId: identity.sessionId,
          sessionVersion: 0,
          turnId: identity.requestId,
          createdAt,
          restored: true,
        });
        const resume = cold.services.conversationSessionOptions().coldResume!;
        const result = resume.resume(identity, new AbortController().signal, {
          retentionRequestId: identity.requestId,
          retentionSession: session,
          onWorkflowPauseController: jest.fn(),
          onRetentionCandidate: retained.save,
        });
        if (!full && mode !== 'compacted') {
          await expect(result).rejects.toThrow();
          expect(cold.authorize).not.toHaveBeenCalled();
          expect(cold.requests).toHaveLength(0);
          return;
        }
        await expect(result).resolves.toMatchObject({
          status: 'completed',
          outcome: { status: 'answer' },
        });
        expect(cold.catalog).not.toHaveBeenCalled();
        expect(cold.requests).toHaveLength(1);
        const body = postText(cold.requests[0]!);
        expect(body.priorDialogueSummary).toBe(full ? undefined : summaryText);
        expect(body.priorDialogue).toHaveLength(full ? 20 : 4);
        const saved = await storage.read(identity.requestId);
        expect(saved?.historicalDialogueParents).toHaveLength(20);
        expect(JSON.stringify(saved)).not.toContain(summaryText);
      },
      openSqliteTestDatabase,
    );
  },
);
