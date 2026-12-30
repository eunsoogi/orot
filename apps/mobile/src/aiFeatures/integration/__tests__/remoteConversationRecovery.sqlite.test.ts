import '../testSupport/remoteConversationKeychain';
import * as diagnostics from '../../../providers/diagnostics';
import { t } from '../../../i18n';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import {
  checkpointCount,
  signal,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { localData } from '../testSupport/featureServiceFixtures';
import {
  chooseApiModel,
  remoteConversationFixtureModel,
  connectTextVendor,
  syntheticConversation,
  reply,
  summaryText,
  postText,
  smallWindow,
  withLongTurns,
} from '../testSupport/remoteConversationHttp';

const vendor = apiKeyProviders[1]!;
const notice = t('ragConversation.conversation.priorDialogueOmitted');
const summarize = reply(vendor, summaryText);
const answer = reply(vendor);
test('a legacy visible subset and a new process use the same complete eligible session and checkpoint', async () => {
  const report = jest.spyOn(diagnostics, 'providerDiagnostic');
  try {
    await connectTextVendor(vendor, smallWindow);
    await withLongTurns(
      async (first, target, database) => {
        const { storage } = target;
        const data = localData([]).data;
        data.conversationArtifactDiscovery = async registry =>
          createConversationArtifactDiscovery({
            database,
            storage,
            registry,
            data,
          });
        const http = syntheticConversation(target, [summarize, answer], {
          data: async () => data,
        });
        const outcome = await http.send({
          retainedHistory: [
            { id: 'turn-20', question: 'Synthetic question turn-20' },
          ],
        });
        expect(outcome).toMatchObject({
          status: 'answer',
          answer: expect.not.stringContaining(notice),
        });
        expect(http.requests).toHaveLength(2);
        expect(postText(http.requests[0]!).turns).toHaveLength(16);
        expect(postText(http.requests[1]!).priorDialogueSummary).toBe(
          summaryText,
        );
        await first.append('turn-21', 21);
        expect(await checkpointCount(database)).toBe(1);
      },
      async ({ storage, session }) => {
        const resumed = syntheticConversation({ storage, session }, [answer]);
        expect(await resumed.send()).toMatchObject({ status: 'answer' });
        expect(resumed.requests).toHaveLength(1);
        const body = postText(resumed.requests[0]!);
        expect(body.priorDialogueSummary).toBe(summaryText);
        expect(body.priorDialogue).toHaveLength(5);
        const original = await storage.readEligiblePromptSession(
          session.id,
          session.version,
          signal,
        );
        expect(original).toHaveLength(21);
        expect(JSON.stringify(original)).not.toContain(summaryText);
      },
    );
    expect(report).toHaveBeenCalled();
    const log = JSON.stringify(report.mock.calls);
    for (const secret of [
      summaryText,
      'Synthetic question',
      'Synthetic answer',
      '고마워요.',
    ])
      expect(log).not.toContain(secret);
  } finally {
    report.mockRestore();
  }
});
test('a retained identity with a different question cannot re-enter through a summary or the verbatim tail', async () => {
  await connectTextVendor(vendor, smallWindow);
  await withLongTurns(async (_, target, db) => {
    for (const id of ['turn-1', 'turn-20']) {
      const http = syntheticConversation(target, [summarize, answer]);
      const result = await http.send({
        retainedHistory: [{ id, question: 'Different question' }],
      });
      expect(result).toMatchObject({ status: 'failure' });
      expect(http.requests).toHaveLength(0);
      expect(await checkpointCount(db)).toBe(0);
    }
  });
});
test('switching to a larger model discards the old summary, as do provider and key changes', async () => {
  await withLongTurns(async (_, target, db) => {
    await connectTextVendor(vendor, smallWindow);
    const initial = syntheticConversation(target, [summarize, answer]);
    await initial.send();
    expect(initial.requests).toHaveLength(2);
    await chooseApiModel(
      vendor,
      32768,
      remoteConversationFixtureModel(vendor, true),
    );
    const larger = syntheticConversation(target, [answer]);
    await larger.send();
    expect(larger.requests).toHaveLength(1);
    expect(postText(larger.requests[0]!).priorDialogue).toHaveLength(20);
    expect(await checkpointCount(db)).toBe(0);
    await chooseApiModel(vendor, smallWindow);
    const again = syntheticConversation(target, [
      reply(vendor, 'New summary'),
      answer,
    ]);
    await again.send();
    expect(postText(again.requests[1]!).priorDialogueSummary).toBe(
      'New summary',
    );
    await apiKeyCredentialStore(vendor).saveKey('synthetic-new-credential');
    const unverified = syntheticConversation(target, []);
    expect(await unverified.send()).toMatchObject({ status: 'failure' });
    expect(unverified.requests).toHaveLength(0);
    await chooseApiModel(vendor, 32768);
    const newKey = syntheticConversation(target, [answer]);
    expect(await newKey.send()).toMatchObject({ status: 'answer' });
    expect(newKey.requests).toHaveLength(1);
    expect(postText(newKey.requests[0]!).priorDialogue).toHaveLength(20);
    expect(await checkpointCount(db)).toBe(0);
    await chooseApiModel(vendor, smallWindow);
    await syntheticConversation(target, [summarize, answer]).send();
    const other = apiKeyProviders[0]!;
    await connectTextVendor(other, 32768);
    const switched = syntheticConversation(target, [reply(other)]);
    await switched.send();
    expect(postText(switched.requests[0]!).priorDialogue).toHaveLength(20);
    expect(await checkpointCount(db)).toBe(0);
  });
});
test.each(['denied', 'offline', 'empty', 'declined by provider'])(
  'summary %s keeps the tail and adds only the existing notice',
  async mode => {
    await connectTextVendor(vendor, smallWindow);
    await withLongTurns(async (_, target, db) => {
      const failed =
        mode === 'offline'
          ? ('offline' as const)
          : mode === 'empty'
            ? reply(vendor, '   ')
            : { status: 403, json: {} };
      const http = syntheticConversation(
        target,
        mode === 'denied' ? [answer] : [failed, answer],
        {
          authorize: async request =>
            mode === 'denied' && !request.payload.responseFormat
              ? 'renewal_required'
              : 'authorized',
        },
      );
      expect(await http.send()).toMatchObject({
        status: 'answer',
        answer: expect.stringContaining(notice),
      });
      expect(http.requests).toHaveLength(mode === 'denied' ? 1 : 2);
      const payload = postText(http.requests.at(-1)!);
      expect(payload.priorDialogueOmitted).toBe(true);
      expect(payload.priorDialogueSummary).toBeUndefined();
      expect(
        payload.priorDialogue
          .slice(-4)
          .map((turn: { answer: string }) => turn.answer),
      ).toEqual(
        [17, 18, 19, 20].map(n =>
          expect.stringMatching(`^Synthetic answer turn-${n} word`),
        ),
      );
      expect(await checkpointCount(db)).toBe(0);
    });
  },
);
test('a length refusal of the answer keeps the existing error and is not retried', async () => {
  await connectTextVendor(vendor, smallWindow);
  await withLongTurns(async (_, target) => {
    const http = syntheticConversation(target, [
      summarize,
      {
        status: 413,
        json: { error: { message: 'Synthetic request too long' } },
      },
    ]);
    expect(await http.send()).toMatchObject({
      status: 'failure',
      kind: 'provider_configuration',
    });
    expect(http.requests).toHaveLength(2);
    expect(postText(http.requests[1]!).priorDialogueSummary).toBe(summaryText);
  });
});
test('Stop during authorization prevents dispatch of the prepared prefix', async () => {
  await connectTextVendor(vendor, smallWindow);
  await withLongTurns(async (_, target, db) => {
    const controller = new AbortController();
    const http = syntheticConversation(target, [answer], {
      authorize: async request => {
        if (!request.payload.responseFormat) controller.abort();
        return 'authorized';
      },
    });
    const outcome = await http.send({}, controller.signal);
    expect(controller.signal.aborted).toBe(true);
    expect(outcome).toMatchObject({ status: 'failure', kind: 'cancelled' });
    expect(await checkpointCount(db)).toBe(0);
    expect(http.requests).toHaveLength(0);
  });
});
test('an earlier turn deleted during authorization leaves this answer with the dialogue it read', async () => {
  await connectTextVendor(vendor, smallWindow);
  await withLongTurns(async (_, target, db) => {
    const http = syntheticConversation(target, [summarize, answer], {
      authorize: async request => {
        if (!request.payload.responseFormat)
          await db.execute('DELETE FROM conversation_artifacts WHERE id=?', [
            'turn-1',
          ]);
        return 'authorized';
      },
    });
    expect(await http.send()).toMatchObject({ status: 'answer' });
    expect(http.requests).toHaveLength(2);
    expect(postText(http.requests[1]!).priorDialogueSummary).toBe(summaryText);
    // The summary covers a turn that is gone, so no later request reuses it.
    expect(await checkpointCount(db)).toBe(0);
  });
});
