import '../../../test-support/mocks/conversationExecution';
import { captionsOf } from '../../aiFeatures/integration/testSupport/savedCallFixture';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import type { ConversationArtifactSource } from '../../conversationTools/conversationArtifactSources';
import { generated } from '../../storage/testSupport/savedResearchOverOneRecord';
import {
  later,
  routeNames,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const text = 'Zaubernuss 요약입니다.';
const callId = 'live-1-2';
const marker = `voice-end:${callId}`;

/** A call of two exchanges that received this source in the second one. */
async function callAbout(
  f: CarriedSummaryHarness,
  source: ConversationArtifactSource,
) {
  const delivery = await f.storage.recordVoiceDelivery({
    markerId: marker,
    key: 'challenge',
    fromOrder: 4,
    sources: [source],
  });
  await f.storage.writeTaskCard({
    sessionId: 'session',
    sessionVersion: 0,
    id: marker,
    createdAt: later(1),
    expectedRevision: null,
    task: { kind: 'voice_end', durationSeconds: 60 },
    observedVoiceCaptions: captionsOf(callId, [
      ['user', 'CALL-U1'],
      ['assistant', 'CALL-A1'],
      ['user', 'CALL-U2'],
      ['assistant', 'CALL-A2'],
    ]),
    captionWriteCurrent: () => true,
    voiceDeliveries: [delivery],
  });
}
/** The saved day, as a call that looks it up receives it. */
const dailyResult = (id: string) =>
  generated('generated_summary', id, 'symptom_summary', id);
const editRecord = (f: CarriedSummaryHarness) =>
  f.records.put('health_observation', {
    ...reportObservation,
    value: { kind: 'quantity', amount: 91, unit: 'count/min' },
  });
const callText = (f: CarriedSummaryHarness) =>
  JSON.stringify(f.requests.at(-1)).match(/CALL-[UA]\d/gu);

describe.each(routeNames)('%s', route => {
  test('a day that a call received is made again: the summary stays, the next request leaves the lines out', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(() => summaryAnswer(text));
      await f.daily();
      await settle();
      await callAbout(f, dailyResult('daily-1'));
      // The summary of this report reads the whole call.
      await f.pattern('pattern', later(2));
      await settle();
      expect(callText(f)).toEqual(['CALL-U1', 'CALL-A1', 'CALL-U2', 'CALL-A2']);
      expect(await f.summary()).toEqual([text]);

      f.respond(() => '형식이 틀린 답');
      await f.daily('daily-2', 'daily-1');
      await settle();
      expect(await f.summary()).toEqual([text]);
      // The record behind both versions still removes it.
      await editRecord(f);
      expect(f.inFile('Zaubernuss')).toBe(false);
      expect(await f.summary()).toBeUndefined();
      f.respond(() => summaryAnswer(text));
      await f.daily('daily-3', 'daily-2');
      await settle();
      expect(callText(f)).toEqual(['CALL-U1', 'CALL-A1', 'CALL-U2']);
    }));

  test('nothing is stored when what a call received closes while the request runs', () =>
    withCarriedSummary(routes[route], async f => {
      const cited = {
        ...reportObservation,
        id: 'cited-by-the-call-only',
        effectiveAt: '2034-07-01T00:00:00Z',
      };
      await f.records.put('health_observation', cited);
      await callAbout(f, await f.source(cited.id));
      f.respond(async () => {
        await f.records.delete('health_observation', cited.id);
        return summaryAnswer(text);
      });
      await f.daily();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(callText(f)).toHaveLength(4);
      expect(f.inFile('Zaubernuss')).toBe(false);
      expect(await f.summary()).toBeUndefined();
    }));
});
