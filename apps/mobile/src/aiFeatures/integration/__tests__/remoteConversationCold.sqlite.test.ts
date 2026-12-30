import '../testSupport/remoteConversationKeychain';
import {
  expectColdRemoteDialogue,
  seedQuietClosedDialogue,
} from '../testSupport/remoteColdDialogueAssertions';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { createConversationTurnRetention } from '../../../ragConversation/conversationTurnRetention';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import * as coldServices from '../coldConversationServices';
import {
  connectTextVendor,
  syntheticConversation,
  reply,
  summaryText,
  withLongTurns,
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
  'omitted-before-pause',
  'quiet-closed-before-pause',
  'minimum-overflow',
  'compacted',
  'compacted-steering',
  'compacted-completed',
  'compacted-completed-steering',
  'delete-prefix',
  'delete-tail',
  'credential',
  'reselect',
])(
  'cold continuation restores only its original remote input (%s)',
  async mode => {
    const quiet = mode === 'quiet-closed-before-pause';
    const full = quiet || mode === 'verbatim' || mode === 'minimum-overflow';
    const omitted = mode === 'omitted-before-pause';
    const completed = mode.includes('completed');
    const steering = mode.includes('steering');
    // Actual shared whole-wire synthetic estimate: 25700 full, 20307 latest four.
    // 24500 leaves 2913 summary tokens plus the 1280 planning reserve.
    // 4096 cannot fit even the minimum; do not manufacture a summary request.
    await connectTextVendor(
      vendor,
      mode === 'minimum-overflow' ? 4096 : full ? 32768 : 24500,
    );
    await withLongTurns(
      async (_, target, db) => {
        const retainedHistory = quiet
          ? await seedQuietClosedDialogue(target, db)
          : undefined;
        await target.storage.startRequest({
          id: identity.requestId,
          sessionId: identity.sessionId,
          sessionVersion: 0,
          question: '고마워요.',
          createdAt,
        });
        let pause = () => {};
        let answerGrants = 0;
        const live = syntheticConversation(
          target,
          full
            ? []
            : [
                omitted ? ('offline' as const) : reply(vendor, summaryText),
                ...(completed
                  ? [
                      {
                        status: 200,
                        json:
                          vendor.id === 'anthropic-api'
                            ? {
                                type: 'message',
                                stop_reason: 'max_tokens',
                                content: [
                                  {
                                    type: 'text',
                                    text: 'Rejected partial reply',
                                  },
                                ],
                              }
                            : {
                                candidates: [
                                  {
                                    finishReason: 'MAX_TOKENS',
                                    content: {
                                      parts: [
                                        { text: 'Rejected partial reply' },
                                      ],
                                    },
                                  },
                                ],
                              },
                      },
                    ]
                  : []),
              ],
          {
            authorize: async request => {
              if (
                request.payload.responseFormat &&
                ++answerGrants === (completed ? 2 : 1)
              )
                pause();
              return 'authorized';
            },
          },
        );
        await live.send({
          retentionRequestId: identity.requestId,
          ...(retainedHistory ? { retainedHistory } : {}),
          onWorkflowPauseController: request => {
            pause = request;
          },
          onWorkflowPaused: async () => false,
          openWorkflowContinuation: async (...args) => {
            const persisted = await target.storage.openWorkflowContinuation(
              ...args,
            );
            if (steering) {
              const initialize = persisted.initialize.bind(persisted);
              persisted.initialize = async (...params) => {
                await initialize(...params);
                expect(
                  await persisted.operationJournal!.steering!.enqueue(
                    'synthetic-steering',
                    'Use plain words',
                  ),
                ).toBe(true);
              };
            }
            return persisted;
          },
        });
        const saved =
          await createConversationColdResumeStorage(db).open(identity);
        expect(live.requests).toHaveLength(full ? 0 : completed ? 2 : 1);
        if (completed) {
          const records = await db.execute(
            'SELECT status,result FROM conversation_operation_journal WHERE operation_id LIKE ?',
            ['model-%'],
          );
          expect(
            records.rows.some(
              row =>
                row.status === 'completed' &&
                String(row.result).includes('cutReply'),
            ),
          ).toBe(true);
          expect(records.rows.some(row => row.status === 'ready')).toBe(true);
          expect(JSON.stringify(records.rows)).not.toContain(
            'Rejected partial reply',
          );
        }
        expect(saved?.reconstruction.completion).toMatchObject({
          version: 3,
          remoteDialogue: { covered: full || omitted ? 0 : 16 },
          measuredDialogue: true,
          priorDialogueNoticeOmitted: omitted,
          ...(omitted || quiet ? { priorDialogueOmitted: true } : {}),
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
        if (!full && !omitted && !mode.startsWith('compacted')) {
          await expect(result).rejects.toThrow();
          expect(cold.authorize).not.toHaveBeenCalled();
          expect(cold.requests).toHaveLength(0);
          expect(cold.metadata.map(request => request.method)).toEqual(
            mode === 'credential' ? ['GET'] : [],
          );
          return;
        }
        await expect(result).resolves.toMatchObject({
          status: 'completed',
          outcome: { status: 'answer' },
        });
        expect(cold.catalog).not.toHaveBeenCalled();
        expect(cold.requests).toHaveLength(1);
        if (steering) {
          if (!completed)
            expect(cold.requests[0]!.body).toContain('Use plain words');
          expect(
            (await db.execute('SELECT status FROM conversation_steering')).rows,
          ).toEqual([{ status: 'applied' }]);
        }
        await expectColdRemoteDialogue({
          mode,
          request: cold.requests[0]!,
          saved: await storage.read(identity.requestId),
          result,
        });
      },
      openSqliteTestDatabase,
    );
  },
);
