import '../testSupport/remoteConversationKeychain';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  sessionFixture,
  signal,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { parseObservedVoiceCaptions } from '../../../voiceConversation/observedVoiceCaptions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadFreshConversationDialogue } from '../freshConversationDialogue';
import { localData } from '../testSupport/featureServiceFixtures';
import { fitsRemoteConversationHistory } from '../remoteConversationBudget';
import {
  connectTextVendor,
  postText,
  reply,
  summaryText,
  syntheticConversation,
} from '../testSupport/remoteConversationHttp';
import {
  conversation,
  onDeviceModel,
  WINDOW,
} from '../testSupport/onDeviceConversationFixture';
import {
  captionsOf,
  isCallEntry,
  longCall,
  saveCall,
  spoken,
} from '../testSupport/savedCallFixture';

const vendor = apiKeyProviders[0]!;
const call = 'live-100-1';
const text = (lines: readonly (readonly [string, string])[]) =>
  lines.map(([, value]) => value).join('');

async function withLongCall(
  run: (f: Awaited<ReturnType<typeof sessionFixture>>) => Promise<void>,
) {
  await withPromptCheckpointFile(async path => {
    const f = await sessionFixture(path);
    await f.append('before', 1);
    try {
      await run(f);
    } finally {
      f.fixture.close();
    }
  });
}

test('a call over 40,000 characters from over 1,000 fragments is saved and offered in full', async () => {
  const { fragments, lines } = longCall();
  expect(fragments.length).toBeGreaterThanOrEqual(1000);
  expect(text(lines).length).toBeGreaterThanOrEqual(40_000);
  // Fragments saved one per line by an earlier build read back the same way.
  const separate = captionsOf(
    call,
    fragments.map(({ role, text: value }) => [role, value] as const),
  );
  expect(parseObservedVoiceCaptions(separate, call)).toEqual(separate);
  await withLongCall(async f => {
    await saveCall(f, call, 2, lines);
    expect(
      await f.storage.readObservedVoiceCaptions(
        f.session.id,
        0,
        `voice-end:${call}`,
      ),
    ).toEqual(captionsOf(call, lines));
    const turns = (await f.storage.readEligiblePromptSession(
      f.session.id,
      0,
      signal,
    ))!;
    expect(turns[0]!.id).toBe('before');
    expect(spoken(turns)).toEqual(lines);
    expect(turns.length).toBeGreaterThan(40);
  });
});

test('a call over the history budget is condensed like typed turns and never displaces the current message', async () => {
  const { lines } = longCall();
  await withLongCall(async f => {
    await saveCall(f, call, 2, lines);
    await connectTextVendor(vendor, 60_000);
    const http = syntheticConversation(f, [
      reply(vendor, summaryText),
      reply(vendor),
    ]);
    expect(await http.send()).toMatchObject({ status: 'answer' });
    expect(http.requests).toHaveLength(2);
    // The summary request covers the call's older parts, still unchanged.
    const summarized = postText(http.requests[0]!).turns;
    const answered = http.requests[1]!;
    const input = postText(answered);
    expect(input.priorDialogueSummary).toBe(summaryText);
    expect(input.priorDialogue).toHaveLength(4);
    expect(text(spoken([...summarized, ...input.priorDialogue]))).toBe(
      text(lines),
    );
    // The current message and the app's instructions are the same as without history.
    const plain = syntheticConversation(
      { ...f, session: { id: 'synthetic-other', version: 0 } },
      [reply(vendor)],
    );
    await plain.send();
    const system = (body: string) => {
      const value = JSON.parse(body);
      return value.system ?? value.systemInstruction;
    };
    expect(system(plain.requests[0]!.body!)).toBeTruthy();
    expect(system(answered.body!)).toEqual(system(plain.requests[0]!.body!));
    expect(answered.body).toContain('고마워요.');
  });
});

test('a small on-device window drops call parts instead of overflowing', async () => {
  const { lines } = longCall(4);
  await withLongCall(async f => {
    await saveCall(f, call, 2, lines);
    const model = onDeviceModel();
    const chat = conversation(model, f);
    await chat.send();
    const [seen] = chat.seen;
    // The omission is reported, and whatever stays fits half of the window.
    expect(seen).toMatchObject({ omitted: true });
    const all = (await f.storage.readEligiblePromptSession(
      f.session.id,
      0,
      signal,
    ))!;
    const sent = all.filter(turn => seen!.turns.includes(turn.question));
    expect(sent).toHaveLength(seen!.turns.length);
    expect(
      fitsRemoteConversationHistory(
        { turns: sent, summary: seen!.summary },
        WINDOW / 2,
      ),
    ).toBe(true);
  });
});

test('a transcript that hit the safety bound says where it stops', async () => {
  await withLongCall(async f => {
    await saveCall(f, call, 2, longCall(4).lines, { truncated: true });
    const calls = (await f.storage.readEligiblePromptSession(
      f.session.id,
      0,
      signal,
    ))!.filter(isCallEntry);
    expect(calls.length).toBeGreaterThan(1);
    const stops = calls.map(({ question }) =>
      question.includes(
        'The saved transcript stops at the end of this part; the rest of the call was not saved.',
      ),
    );
    expect(stops).toEqual(calls.map((_, index) => index === calls.length - 1));
  });
});

test('a request with a selected target reads only the shown calls and trims their oldest parts', async () => {
  await withLongCall(async f => {
    const { lines } = longCall(4);
    await saveCall(f, call, 2, lines);
    await saveCall(f, 'live-200-2', 3, [['user', '화면에 없는 통화']]);
    const load = (shown: string[], limit: number) =>
      loadFreshConversationDialogue(
        {
          messages: [],
          session: f.session,
          retainedHistory: [
            { id: 'before', question: 'Synthetic question before' },
          ],
          retainedVoiceCallIds: shown,
          data: {
            ...localData([]).data,
            openConversationArtifactStorage: async () => f.storage,
          },
          registry: new LocalEvidenceReferenceRegistry(),
          signal,
        },
        false,
        turns => turns.length <= limit,
      );
    const all = (await load([`voice-end:${call}`], 100))!;
    expect(spoken(all.priorTurns)).toEqual(lines);
    expect(all.omitted).toBe(false);
    const bounded = (await load([`voice-end:${call}`], 3))!;
    expect(bounded.priorTurns).toEqual([
      all.priorTurns[0],
      ...all.priorTurns.slice(-2),
    ]);
    expect(bounded.omitted).toBe(true);
    // Call text is never an authored statement that could be remembered.
    expect(bounded.protectedAuthoredSources?.map(({ id }) => id)).toEqual([
      'before',
    ]);
    expect((await load([], 100))!.priorTurns).toHaveLength(1);
  });
});
