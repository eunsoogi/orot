import type { LanguageModelRequest } from '@orot/model-runtime';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
} from '../testSupport/overviewCanonicalVisitFixture';
import { now } from '../testSupport/persistenceFixtures';
import { runVisitQuestionWorkflow } from '../workflow';
import * as civilTime from '../../../i18n/civilTime';

const observed =
  '최근 기록된 체중 72.4 kg을 이번 진료에서 어떻게 활용하면 좋을까요?';
const observedRationale = '최근 체중 기록을 의료진과 함께 살펴볼 수 있어요.';
const offered = (
  questionText: string,
  rationale: string,
  evidenceId: string,
) => ({
  kind: 'confirmed_fact',
  priority: 'routine',
  questionText,
  rationale,
  evidenceIds: [evidenceId],
});

function topicIds(request: LanguageModelRequest) {
  const marker = 'Record topics [evidenceId,review,topic]: ';
  const line = request.messages
    .flatMap(message =>
      message.role !== 'tool' && typeof message.content === 'string'
        ? message.content.split('\n')
        : [],
    )
    .find(text => text.startsWith(marker));
  if (!line)
    throw new Error(
      'The protected closed writer should keep both checked topics.',
    );
  const topics = JSON.parse(line.slice(marker.length)) as Array<
    [string, string, { topic: string }]
  >;
  const idFor = (name: string) =>
    topics.find(([, , topic]) => topic.topic === name)?.[0];
  const measurement = idFor('measurements');
  const symptom = idFor('symptoms');
  if (!measurement || !symptom)
    throw new Error('Both synthetic topics must be admitted.');
  return { measurement, symptom };
}

test.each([
  'mixed first',
  'mixed correction',
  'wrong owner',
  'exact date',
  'wrong date',
  'all invalid',
  'foreign',
  'unsafe',
] as const)(
  'settles only unchanged checked Visit questions through the protected local graph: %s',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    // The period follows the person's device, whatever zone runs this test.
    const zone = jest
      .spyOn(civilTime, 'deviceTimeZone')
      .mockReturnValue('Asia/Seoul');
    const fixture = await visitHealthFixture('measurements');
    try {
      for (const [index, amount] of [72, 72.2, 72.4].entries()) {
        // The latest October 2 UTC observation is October 3 in the
        // selection's Asia/Seoul period. The writer must not use UTC's day.
        const effectiveAt =
          index === 2
            ? '2026-10-02T17:00:00.000Z'
            : `2026-10-0${index + 1}T01:00:00.000Z`;
        await fixture.records.put('health_observation', {
          ...fixture.observation,
          id: index === 0 ? fixture.observation.id : `checked-mass-${index}`,
          concept: 'body_mass',
          effectiveAt,
          recordedAt: effectiveAt,
          ingestedAt: effectiveAt,
          value: { kind: 'quantity', amount, unit: 'kg' },
        });
      }
      const effectiveAt = '2026-10-04T01:00:00.000Z';
      await fixture.records.put('symptom_entry', {
        id: 'checked-synthetic-symptom',
        description: '기침',
        status: 'active',
        effectiveAt,
        recordedAt: effectiveAt,
        ingestedAt: effectiveAt,
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      const questionText =
        mode === 'exact date' || mode === 'wrong date'
          ? `10월 ${mode === 'exact date' ? 3 : 2}일에 기록된 체중 72.4 kg을 이번 진료에서 어떻게 활용하면 좋을까요?`
          : observed;
      const transport = scriptedProvider((request, call) => {
        const { measurement, symptom } = topicIds(request);
        const good = offered(questionText, observedRationale, measurement);
        const bad = offered(
          mode === 'unsafe'
            ? '복용약을 즉시 중단하세요.'
            : '기침 기록을 진료 때 어떻게 설명하면 좋을까요?',
          mode === 'wrong owner'
            ? '체중이 72.4 kg으로 기록됐어요.'
            : '기침이 999번 있었다고 기록됐어요.',
          mode === 'foreign' ? 'unissued' : symptom,
        );
        return complete({
          type: 'result',
          value: {
            status: 'suggestions',
            questions:
              mode === 'wrong date'
                ? [good]
                : mode === 'all invalid' ||
                    (mode === 'mixed correction' && call === 0)
                  ? [bad]
                  : [bad, good],
          },
        });
      });
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: transport.selection,
        providerOptions: transport.options,
        generatedTools: passiveTools(),
        request: canonicalVisitRequest,
        directOverview: true,
      });
      const positive =
        mode === 'mixed first' ||
        mode === 'mixed correction' ||
        mode === 'wrong owner' ||
        mode === 'exact date';
      expect(transport.requests).toHaveLength(
        mode === 'mixed correction' ||
          mode === 'all invalid' ||
          mode === 'foreign' ||
          mode === 'wrong date'
          ? 2
          : 1,
      );
      expect(result.status).toBe(positive ? 'ready' : 'rejected_output');
      expect(await fixture.records.list('visit_question')).toEqual([]);
      if (!positive) {
        expect(result).not.toHaveProperty('questions');
        return;
      }
      if (result.status !== 'ready') throw new Error(result.status);
      expect(result.questions).toHaveLength(1);
      const [question] = result.questions;
      expect(question).toMatchObject({
        questionText,
        rationale: observedRationale,
      });
      expect(question!.citations).toHaveLength(1);
      expect(question!.citations[0]?.locator).toMatchObject({
        kind: 'health_context_period',
        topic: 'measurements',
      });
      expect(question!.citations[0]?.content).toContain(
        '"latest":{"amount":72.4,"occurredAt":"2026-10-02T17:00:00.000Z"}',
      );
      expect(question!.citations[0]?.content).toContain('"unit":"kg"');
      expect(question!.citations[0]?.content).not.toContain('999');
      await fixture.save({ questions: result.questions });
      expect(await fixture.records.list('visit_question')).toMatchObject([
        { questionText },
      ]);
    } finally {
      zone.mockRestore();
      fixture.close();
      jest.useRealTimers();
    }
  },
);
