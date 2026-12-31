import '../testSupport/remoteConversationKeychain';
import {
  ANALYSIS_RESPONSE_RESERVE,
  estimatedRequestInputTokens,
} from '../../../../../../packages/agent-runtime/src/multiAgent/analysisContextBudget';
import { NATIVE_ENVELOPE_RESERVE } from '../../../../../../packages/agent-runtime/src/multiAgent/nativeContextTokens';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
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
  withLongTurns,
} from '../testSupport/remoteConversationHttp';

describe.each(apiKeyProviders.map(vendor => [vendor.id, vendor] as const))(
  '%s remote history',
  (id, vendor) => {
    it.each([-1, 0, 1])(
      'sends exactly the eligible session at limit + %i estimated tokens',
      async difference => {
        await withLongTurns(async (first, target, db) => {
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
          // Measure the original complete request through its actual consent
          // boundary, not the former arbitrary half-window dialogue estimate.
          await connectTextVendor(vendor, 32768);
          const original = syntheticConversation(target, [reply(vendor)]);
          expect(await original.send()).toMatchObject({ status: 'answer' });
          expect(original.requests).toHaveLength(1);
          const [admitted] = original.authorize.mock.calls.at(-1)!;
          const cost = estimatedRequestInputTokens(admitted.payload);
          const reserve = ANALYSIS_RESPONSE_RESERVE + NATIVE_ENVELOPE_RESERVE;
          expect(cost).toBeGreaterThan(0);
          await connectTextVendor(vendor, cost + reserve - difference);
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
          if (!compact) {
            const [request] = http.authorize.mock.calls.at(-1)!;
            expect(estimatedRequestInputTokens(request.payload)).toBe(cost);
          }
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

    test('sends the original complete wire when even the latest four cannot fit', async () => {
      await connectTextVendor(vendor, 4096);
      await withLongTurns(async (_, target, db) => {
        const http = syntheticConversation(target, [
          {
            status: 413,
            json: { error: { message: 'Synthetic request too long' } },
          },
        ]);
        expect(await http.send()).toMatchObject({
          status: 'failure',
          kind: 'provider_configuration',
        });
        // The full wire reaches the provider; no impossible summary request,
        // no fabricated truncation, and no second provider attempt.
        expect(http.requests).toHaveLength(1);
        expect(http.authorize).toHaveBeenCalledTimes(1);
        const [request] = http.authorize.mock.calls[0]!;
        expect(estimatedRequestInputTokens(request.payload)).toBeGreaterThan(
          4096,
        );
        const payload = postText(http.requests[0]!);
        expect(payload.priorDialogue).toHaveLength(20);
        expect(payload.priorDialogueOmitted).toBe(false);
        expect(payload.priorDialogueSummary).toBeUndefined();
        expect(await checkpointCount(db)).toBe(0);
      });
    });
  },
);
