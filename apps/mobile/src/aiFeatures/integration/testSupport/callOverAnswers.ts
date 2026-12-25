import { givenToCall } from '../../../voiceConversation/liveCallDeliveries';
import { fakeCallCaptions } from '../../../voiceConversation/testSupport/fakeCallCaptions';
import { openLiveReadCall } from '../../../voiceConversation/testSupport/liveReadCallFixture';
import {
  turnText,
  type Fixture,
} from '../../../storage/testSupport/closingReasons';
import type { AiFeatureLocalData } from '../localData';
import { closedAnswerData } from './closedAnswerRoutes';

export const callEndedAt = '2026-10-05T00:05:00.000Z';
export const exchanges = [1, 2, 3] as const;
export const lineText = (role: 'user' | 'assistant', exchange: number) =>
  `${role === 'user' ? 'CALL-ASKED' : 'CALL-SPOKEN'}-${exchange}-TEXT`;
/** Every line of the call, in order. */
export const callLines = exchanges.flatMap(n => [
  lineText('user', n),
  lineText('assistant', n),
]);
export const linesIn = (text: string, lines: readonly string[] = callLines) =>
  lines.filter(line => text.includes(line));

let calls = 0;

/** A synthetic Live call over the saved answers of a fixture. Synthetic data. */
export async function openCall(
  f: Fixture,
  more: Partial<AiFeatureLocalData> = {},
) {
  // What the calls received is kept per call for the whole test file.
  const callId = `live-100-${++calls}`;
  const live = await openLiveReadCall({
    callId,
    openData: async () => ({
      ...closedAnswerData(f),
      // This fixture has no protected read connection to prove.
      borrowLiveHealthProof: () => ({
        current: () => true,
        beforeDispatch: () => () => {},
        dispose() {},
      }),
      ...more,
    }),
  });
  const { bridge } = live;
  return {
    ...live,
    ...fakeCallCaptions({ native: bridge, callId }),
    callId,
    marker: `voice-end:${callId}`,
    /** The person asks for a saved answer and the call receives it. */
    readAnswer: (query: string) =>
      live.read('request', 'local-conversation-artifacts', { query }),
    /** The production writer of a call that ended. */
    async hangUp(
      deliveries: readonly string[] | null | undefined = givenToCall(callId),
      createdAt = callEndedAt,
    ) {
      const captions = await bridge.readLiveCallCaptions(callId);
      live.close();
      return f.storage.writeTaskCard({
        sessionId: 'selected',
        sessionVersion: 0,
        id: `voice-end:${callId}`,
        createdAt,
        expectedRevision: null,
        task: { kind: 'voice_end', durationSeconds: 60 },
        observedVoiceCaptions: captions,
        captionWriteCurrent: () => true,
        voiceDeliveries: deliveries ?? undefined,
      });
    },
  };
}

/** Three exchanges; one saved answer is given in one of them. */
export async function callThatReads(
  f: Fixture,
  exchange: number,
  answer = 'near',
) {
  const call = await openCall(f);
  for (const n of exchanges) {
    await call.user(lineText('user', n));
    if (n === exchange)
      expect(await call.readAnswer(turnText(answer).answer)).toContain(
        turnText(answer).answer,
      );
    await call.assistant(lineText('assistant', n));
  }
  return call;
}

/** The parts of the call as a request names them now. */
export async function partsOf(f: Pick<Fixture, 'storage'>, marker: string) {
  const turns = await f.storage.readProtectedPromptHistory(
    'selected',
    0,
    [marker],
    new AbortController().signal,
  );
  return turns!.filter(({ id }) => id.startsWith(marker));
}

/** A typed answer whose request held only these parts of the call. */
export async function answerAfterCall(
  f: Fixture,
  marker: string,
  id = 'aftercall',
) {
  const parents = (await partsOf(f, marker)).map(turn => ({
    id: turn.id,
    createdAt: turn.createdAt,
  }));
  return f.save(id, {
    createdAt: '2026-10-05T00:06:00.000Z',
    ...turnText(id),
    historicalDialogueParents: parents,
  });
}
