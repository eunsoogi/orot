import {
  DEFAULT_MULTI_AGENT_BUDGET,
  type EvidenceItem,
} from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { buildTaskRequest } from '../../../../../../packages/agent-runtime/src/multiAgent/requests';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { ownsCanonicalHealthPromptEvidence } from '../../../aiFeatures/integration/healthContextEvidence';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { ragConversationTask } from '../../../ragConversation/task';
import { restoreScopedConversationTask } from '../../../ragConversation/scopedConversationTask';
import {
  input,
  record,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { withCanonicalHealthPromptWitness } from '../../canonicalHealthPromptWitness';
import { serializeAppleRequest } from '../serializeRequest';

function exactSyntheticMessage(content: string, items: EvidenceItem[]) {
  const task = withCanonicalHealthPromptWitness(
    {
      ...ragConversationTask,
      createMessages: () => [{ role: 'user', content }],
    },
    item => items.includes(item),
  );
  return task.createMessages({
    ...input,
    evidence: { ...input.evidence, items },
  });
}

test('passes structured health facts once and replaces complete date lists with exact inclusive periods', () => {
  const dates = Array.from(
    { length: 7 },
    (_, index) => `2026-10-0${index + 1}`,
  );
  const facts = {
    topic: 'measurements',
    quantities: [
      {
        concept: 'heart_rate',
        unit: 'count/min',
        minimumSample: 60,
        maximumSample: 100,
        comparison: {
          previousDates: dates,
          recentDates: dates,
          previousRecordedDays: 4,
          recentRecordedDays: 5,
          previousMean: 70,
          recentMean: 75,
          difference: 5,
        },
      },
    ],
    limitations: ['unrecorded_days_are_unknown_not_zero_or_missed_doses'],
  };
  const body = {
    request: '기록을 정리해줘',
    records: [
      {
        evidenceId: 'evidence-1',
        sourceKind: 'personal_record',
        content: 'health_context: ' + JSON.stringify(facts),
      },
    ],
  };
  const content = JSON.stringify(body);
  const result = serializeAppleRequest({
    messages: exactSyntheticMessage(content, [
      { ...record, ...body.records[0]!, sourceKind: 'personal_record' },
    ]),
  });
  const rendered = JSON.parse(result.prompt.slice('user: '.length));
  expect(rendered.records[0]).toEqual({
    evidenceId: 'evidence-1',
    sourceKind: 'personal_record',
    content: {
      kind: 'health_context',
      facts: {
        ...facts,
        quantities: [
          {
            ...facts.quantities[0],
            comparison: {
              previousPeriod: {
                fromInclusive: dates[0],
                toInclusive: dates[6],
                calendarDays: 7,
              },
              recentPeriod: {
                fromInclusive: dates[0],
                toInclusive: dates[6],
                calendarDays: 7,
              },
              previousRecordedDays: 4,
              recentRecordedDays: 5,
              previousMean: 70,
              recentMean: 75,
              difference: 5,
            },
          },
        ],
      },
    },
  });
  expect(result.prompt.length).toBeLessThan(content.length);
  expect(JSON.stringify(body)).toBe(content);
});

test('preserves nonconsecutive dates, malformed content, free text and unrelated source formats', () => {
  const quantity = {
    comparison: { previousDates: ['2026-10-01', '2026-10-03'] },
  };
  const records = [
    {
      evidenceId: 'nonconsecutive',
      sourceKind: 'personal_record' as const,
      content: 'health_context: ' + JSON.stringify({ quantities: [quantity] }),
    },
    { content: 'health_context: {not-json' },
    { content: 'transcript: {"text":"synthetic"}' },
  ];
  const result = serializeAppleRequest({
    messages: exactSyntheticMessage(JSON.stringify({ records }), [
      { ...record, ...records[0]!, sourceKind: 'personal_record' },
    ]),
  });
  const rendered = JSON.parse(result.prompt.slice('user: '.length));
  expect(rendered.records[0].content.facts.quantities[0]).toEqual(quantity);
  expect(rendered.records.slice(1)).toEqual(records.slice(1));
  expect(
    serializeAppleRequest({
      messages: [{ role: 'user', content: '기록 그대로' }],
    }).prompt,
  ).toBe('user: 기록 그대로');
});

test.each([
  ['legacy', ragConversationTask],
  ['scoped', restoreScopedConversationTask('79:75:100000')!],
  [
    'scoped typed',
    restoreScopedConversationTask('79:86p1:100000:typed-operation')!,
  ],
] as const)(
  'compacts only an issued current aggregate and exact %s message; copied JSON and mixed literature stay verbatim',
  async (version, task) => {
    const fixture = await healthContextFixture();
    try {
      const provider = new AppleFoundationModelsProvider({
        getAvailability: async () => ({ status: 'available' }),
        generate: () => {
          throw Error('No inference during serialization');
        },
        stream: () => {
          throw Error('No inference during serialization');
        },
        cancel: () => {},
      });
      const witness = (item: EvidenceItem) =>
        ownsCanonicalHealthPromptEvidence(fixture.registry, item);
      async function request(items: EvidenceItem[], owns = witness) {
        const result = await buildTaskRequest(
          provider,
          withCanonicalHealthPromptWitness(task, owns),
          { ...input, evidence: { ...input.evidence, items } },
          DEFAULT_MULTI_AGENT_BUDGET,
        );
        if (result.status !== 'ready')
          throw Error('Expected actual structured stock request');
        return result.request;
      }
      const original = JSON.parse(JSON.stringify(fixture.item)) as EvidenceItem;
      const real = await request([
        original,
        { ...record, evidenceId: 'raw-unmodified' },
      ]);
      const copied = {
        ...real,
        messages: real.messages.map(message => ({ ...message })),
      };
      const baseline = serializeAppleRequest(copied).prompt;
      const actual = serializeAppleRequest(real).prompt;
      const body = (prompt: string) =>
        JSON.parse(prompt.split('\n')[0]!.slice('user: '.length));
      const source = body(baseline);
      const compact = body(actual);
      if (version !== 'legacy') {
        expect(source).not.toHaveProperty('answerRequirements');
        expect(source).not.toHaveProperty('temporalRequirements');
        expect(compact).not.toHaveProperty('answerRequirements');
        expect(compact).not.toHaveProperty('temporalRequirements');
      }
      expect(compact.evidence[0]).toMatchObject({
        evidenceId: original.evidenceId,
        content: { kind: 'health_context', facts: { topic: 'measurements' } },
      });
      expect(source.evidence[0].content).toBe(original.content);
      expect(compact.evidence[1]).toEqual(source.evidence[1]);
      expect(compact.coverage).toEqual(source.coverage);
      expect(compact.conflicts).toEqual(source.conflicts);
      expect(actual.split('\n').slice(1)).toEqual(
        baseline.split('\n').slice(1),
      );
      const foreign = new LocalEvidenceReferenceRegistry();
      for (const untrusted of [
        await request([original], item =>
          ownsCanonicalHealthPromptEvidence(foreign, item),
        ),
        await request([{ ...original, content: original.content + ' ' }]),
        await request([
          { ...original, evidenceRevision: 'lookalike-revision' },
        ]),
        await request([{ ...record, content: original.content }]),
        await request([
          original,
          {
            ...record,
            sourceKind: 'external_medical',
            sourceId: 'europe-pmc',
            evidenceId: 'mixed-external',
          },
        ]),
      ]) {
        expect(serializeAppleRequest(untrusted).prompt).toBe(
          serializeAppleRequest({
            ...untrusted,
            messages: untrusted.messages.map(message => ({ ...message })),
          }).prompt,
        );
      }
    } finally {
      fixture.close();
    }
  },
);
