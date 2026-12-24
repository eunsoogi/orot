import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import { runVisitQuestionWorkflow } from '../workflow';

test.each([
  ['evidence-1', 'ready', 1],
  // Asked for once more; this model repeats the unknown ID.
  ['unoffered-fixture-id', 'rejected_output', 2],
] as const)(
  'native Visit emits each source selection only inside the question (%s -> %s, %d calls)',
  (evidenceId, expectedStatus, calls) =>
    withProtectedVisit(async fixture => {
      const tx = scriptedProvider(() => {
        return complete({
          type: 'result',
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText:
                  '진료 때 수면 기록 중 어떤 부분을 보여 드리면 도움이 될까요?',
                rationale: '기록을 진료에 어떻게 활용할지 알아볼 수 있어요.',
                priority: 'routine',
                evidenceIds: [evidenceId],
              },
            ],
          },
        });
      });
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: tx.selection,
        providerOptions: tx.options,
        generatedTools: passiveTools(),
        request: canonicalVisitRequest,
        directOverview: true,
        confirmConsent,
      });
      expect(tx.requests).toHaveLength(calls);
      const request = tx.requests[0]!;
      expect(request.responseFormat?.name).toBe('task_response');
      const wire = serializeAppleRequest(request, 8192);
      const schema = wire.nativeResponseSchema;
      expect(schema?.kind).toBe('object');
      if (schema?.kind !== 'object') throw new Error('Missing writer schema.');
      expect(schema.properties.map(property => property.name)).toEqual([
        'type',
        'value',
      ]);
      expect(JSON.stringify(schema)).toContain('evidenceIds');
      expect(wire.instructions).not.toContain(
        'citations contain their unique union',
      );
      expect(wire.instructions).not.toMatch(
        /citations contain|citations=\[\]/i,
      );
      expect(wire.prompt).not.toContain('citations=[]');
      expect(wire.prompt).toContain('evidence-1');
      expect(wire.prompt).not.toContain('unoffered-fixture-id');
      expect(result.status).toBe(expectedStatus);
      expect(confirmConsent).not.toHaveBeenCalled();
      if (result.status === 'ready') {
        expect(result.questions[0]?.citations).toHaveLength(1);
        expect(result.questions[0]?.citations[0]?.locator).toMatchObject({
          kind: 'health_context_period',
          topic: 'sleep',
        });
      }
    }),
);
