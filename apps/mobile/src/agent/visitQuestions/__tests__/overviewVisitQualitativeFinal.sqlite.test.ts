import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
} from '../testSupport/overviewCanonicalVisitFixture';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { now } from '../testSupport/persistenceFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

const grounded = '심박수 75회/분 기록을 진료 때 어떻게 살펴보면 도움이 될까요?';
const rejected = '심박수가 분당 999회였는데 진료 때 어떻게 설명할까요?';

function textOf(request: LanguageModelRequest) {
  return request.messages
    .map(message =>
      message.role !== 'tool' && typeof message.content === 'string'
        ? message.content
        : '',
    )
    .join('\n');
}

test.each(['first', 'correction', 'reject'] as const)(
  'closed direct Visit projects compact exact measurements and rejects invented facts: %s',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    try {
      const fixture = await visitHealthFixture('measurements');
      try {
        const [pulse] = await fixture.records.list('health_observation');
        if (!pulse) throw new Error('The fixture needs a pulse record.');
        await fixture.records.put('health_observation', {
          ...pulse,
          value: { kind: 'quantity', amount: 67, unit: 'count/min' },
        });
        const effectiveAt = '2026-10-02T02:00:00.000Z';
        await fixture.records.put('health_observation', {
          ...pulse,
          id: 'agenda-second-pulse',
          effectiveAt,
          recordedAt: effectiveAt,
          ingestedAt: effectiveAt,
          value: { kind: 'quantity', amount: 75, unit: 'count/min' },
        });
        await fixture.records.put('health_observation', {
          ...pulse,
          id: 'agenda-weight',
          concept: 'body_mass',
          effectiveAt,
          recordedAt: effectiveAt,
          ingestedAt: effectiveAt,
          value: { kind: 'quantity', amount: 72.4567, unit: 'kg' },
        });
        await fixture.records.put('symptom_entry', {
          id: 'agenda-cough',
          status: 'active',
          effectiveAt,
          recordedAt: effectiveAt,
          ingestedAt: effectiveAt,
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          description: '기침',
          severity: 2,
        });
        const transport = scriptedProvider((_wire, call) => {
          // A source-backed numeric question is legitimate, while an invented
          // amount remains invalid. This is a synthetic wire, not an Apple-model claim.
          const bad =
            mode === 'reject' || (mode === 'correction' && call === 0);
          return complete({
            type: 'result',
            value: {
              status: 'suggestions',
              questions: [
                {
                  kind: 'confirmed_fact',
                  questionText: bad ? rejected : grounded,
                  rationale:
                    '측정 기록을 진료에 어떻게 활용할지 알아볼 수 있어요.',
                  priority: 'routine',
                  evidenceIds: ['evidence-1'],
                },
              ],
            },
            citations: ['evidence-1'],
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
        expect(transport.requests).toHaveLength(mode === 'first' ? 1 : 2);
        for (const request of transport.requests) {
          expect(request.tools ?? []).toEqual([]);
          const wire = textOf(request);
          expect(wire).toContain('심박수');
          expect(wire).toContain('75 회/분');
          expect(wire).toContain('체중');
          expect(wire).toContain('72.4567 kg');
          // The validator reads dates on the local calendar, so the model gets
          // that date and never the stored UTC time.
          expect(wire).toContain('"date":"2026-10-02"');
          expect(wire).not.toContain(effectiveAt);
          expect(wire).toContain('기침');
          expect(wire).toContain('Synthetic outpatient visit');
          expect(wire).not.toMatch(
            /Keep each value with its cited unit|Use supplied sleep durations|Copy exact necessary dates/u,
          );
          expect(
            request.messages.some(message => message.role === 'assistant'),
          ).toBe(false);
          expect(wire).not.toMatch(
            /minimumSample|maximumSample|개별 측정 범위|"severity":|"정도":|recordedDays|기록 일수|searchedSourceIds|2026-11-01T09:00|999회|heart_rate|body_mass/u,
          );
        }
        expect(await fixture.records.list('visit_question')).toEqual([]);
        if (mode === 'reject') {
          expect(result.status).toBe('rejected_output');
          expect(result).not.toHaveProperty('questions');
          return;
        }
        if (result.status !== 'ready') throw new Error(result.status);
        expect(result.questions[0]?.questionText).toBe(grounded);
        const citation = result.questions[0]?.citations[0];
        expect(citation?.locator).toMatchObject({
          kind: 'health_context_period',
          topic: 'measurements',
        });
        expect(citation?.content).toContain('"minimumSample":67');
        expect(citation?.content).toContain('"maximumSample":75');
        expect(citation?.content).toContain('"unit":"count/min"');
      } finally {
        fixture.close();
      }
    } finally {
      jest.useRealTimers();
    }
  },
);
