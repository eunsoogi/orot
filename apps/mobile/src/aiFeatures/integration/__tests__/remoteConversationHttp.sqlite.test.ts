import '../testSupport/remoteConversationKeychain';
import { estimatedMessagesTokens } from '@orot/agent-runtime';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  withPromptSessionConnections,
  signal,
  checkpointCount,
} from '../../../storage/testSupport/promptCheckpointSessions';
import {
  connectTextVendor,
  remoteConversationFixtureModel,
  syntheticConversation,
  reply,
  summaryText,
  postText,
} from '../testSupport/remoteConversationHttp';

describe.each(apiKeyProviders.map(vendor => [vendor.id, vendor] as const))(
  '%s remote history',
  (id, vendor) => {
    it.each([-1, 0, 1])(
      'sends exactly the eligible session at limit + %i estimated tokens',
      async difference => {
        await withPromptSessionConnections(async (first, target, db) => {
          await first.append('uncommitted', 21, { status: 'partial' });
          await first.append('wrong-session', 22, {
            sessionId: 'synthetic-other',
          });
          const { session, storage } = target;
          const turns = (await storage.readEligiblePromptSession(
            session.id,
            session.version,
            signal,
          ))!;
          const cost = turns.reduce(
            (total, t) =>
              total +
              estimatedMessagesTokens([
                { role: 'user', content: t.question },
                { role: 'assistant', content: t.answer },
              ]),
            0,
          );
          await connectTextVendor(vendor, 2 * (cost - difference));
          const compact = difference > 0;
          const http = syntheticConversation(target, [
            ...(compact ? [reply(vendor, summaryText)] : []),
            reply(vendor),
          ]);
          const outcome = await http.send();
          expect(outcome).toMatchObject({ status: 'answer' });
          expect(http.catalog).not.toHaveBeenCalled();
          expect(http.requests.map(r => r.method)).toEqual(
            compact ? ['POST', 'POST'] : ['POST'],
          );
          expect(http.authorize).toHaveBeenCalledTimes(http.requests.length);
          for (const [request] of http.authorize.mock.calls) {
            expect(request).toMatchObject({
              providerId: id,
              modelId: remoteConversationFixtureModel(vendor),
              recipient: vendor.recipient,
              consentScope: { purpose: 'record_conversation' },
            });
          }
          for (const request of http.requests) {
            expect(request.url + request.body).toContain(
              remoteConversationFixtureModel(vendor),
            );
            expect(request.headers).toEqual(http.requests[0]!.headers);
            expect(request.body).not.toMatch(
              /wrong-session|uncommitted|synthetic-session/,
            );
          }
          if (compact) {
            const summary = postText(http.requests[0]!);
            expect(summary).toEqual({
              turns: turns
                .slice(0, 16)
                .map(({ createdAt, question, answer }) => ({
                  createdAt,
                  question,
                  answer,
                })),
            });
          }
          const payload = postText(http.requests[http.requests.length - 1]!);
          expect(payload.priorDialogueSummary).toBe(
            compact ? summaryText : undefined,
          );
          expect(payload.priorDialogueOmitted).toBe(false);
          const expected = compact ? turns.slice(-4) : turns;
          expect(
            payload.priorDialogue.map(
              (entry: { answer: string }) => entry.answer,
            ),
          ).toEqual(expected.map(turn => turn.answer));
          expect(
            payload.previousConversation
              .filter((m: { role: string }) => m.role === 'user')
              .map((m: { content: string }) => m.content),
          ).toEqual(expected.map(turn => turn.question));
          expect(await checkpointCount(db)).toBe(Number(compact));
        });
      },
    );
  },
);
