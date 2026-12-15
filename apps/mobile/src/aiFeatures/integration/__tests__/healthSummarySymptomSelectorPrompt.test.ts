import type { TaskResponderInput } from '@orot/agent-runtime';
import type { LanguageModelMessage } from '@orot/model-runtime';
import { deferBoundSymptomDescriptions } from '../healthSummarySymptomSelectorPrompt';

const complete = 'Synthetic private note that the app will render in full.';
const effectiveAt = '2026-10-01T00:00:00Z';
const content =
  'health_context: ' +
  JSON.stringify({
    topic: 'symptoms',
    period: {
      fromInclusive: effectiveAt,
      toExclusive: '2026-10-02T00:00:00Z',
      timeZone: 'UTC',
    },
    limitations: ['unrecorded days are unknown'],
    symptoms: {
      entryCount: 1,
      recordedDays: 1,
      latest: [{ effectiveAt, description: complete }],
    },
  });
const item = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-record',
  sourceRevision: 'r1',
  evidenceId: 'e1',
  evidenceRevision: 'r1',
  locator: { kind: 'health_context_period' },
  effectiveTime: effectiveAt,
  reviewState: 'reviewed',
  content,
} as const;
const input: TaskResponderInput = {
  request: 'Synthetic fixed summary',
  evidence: { items: [item], conflicts: [], coverage: [] },
};
const messages = [
  {
    role: 'user',
    content: JSON.stringify({
      records: [
        { evidenceId: item.evidenceId, sourceKind: item.sourceKind, content },
      ],
    }),
  },
] as const satisfies readonly LanguageModelMessage[];
function schema(choices: string[]) {
  return {
    properties: {
      recordSummaries: {
        properties: {
          e1: {
            required: ['symptoms'],
            properties: { symptoms: { enum: choices } },
          },
        },
      },
    },
  };
}

it('keeps dated selector metadata, exact evidence ID and material limits while leaving the original whole', () => {
  const [projected] = deferBoundSymptomDescriptions(
    messages,
    input,
    schema(['recent_entries']),
  );
  expect(projected?.role).toBe('user');
  if (projected?.role !== 'user') throw new Error('Expected user message');
  const text = projected.content;
  expect(text).not.toContain(complete);
  expect(text).toContain(effectiveAt);
  expect(text).toContain('unrecorded days are unknown');
  expect(text).toContain('e1');
  expect(text).toContain('recent_entries');
  expect(input.evidence.items[0]!.content).toBe(content);
  expect(messages[0]!.content).toContain(complete);
});

it('preserves the original when prose is permitted, a selector has choices, or an alias does not prove the original', () => {
  const inspect = (expected: ReturnType<typeof schema>) =>
    deferBoundSymptomDescriptions(messages, input, expected)[0];
  expect(inspect(schema(['recent_entries', 'omit']))).toBe(messages[0]);
  const normal = schema(['recent_entries']);
  const publicSchema = { properties: { ...normal.properties, sections: {} } };
  expect(inspect(publicSchema)).toBe(messages[0]);
  expect(
    deferBoundSymptomDescriptions(
      messages,
      { ...input, evidence: { ...input.evidence, items: [] } },
      normal,
    )[0],
  ).toBe(messages[0]);
});
