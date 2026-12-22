import { embeddedResultCitationDecoder } from '../src/multiAgent/citationSchema';
import { taskResponseSchema } from '../src/multiAgent/protocol';
import type { TaskResponderContract } from '../src';

const task: TaskResponderContract = {
  taskType: 'sample',
  taskVersion: '1',
  systemPrompt: 'Synthetic',
  resultSchema: { type: 'string' },
  createMessages: () => [],
  validateResult: (value) => ({ status: 'valid', value }),
  constrainCitationIds: true,
} as TaskResponderContract;
const input = {
  request: 'Synthetic',
  evidence: {
    items: [
      {
        sourceKind: 'personal_record' as const,
        sourceId: 's',
        sourceRevision: '1',
        evidenceId: 'current',
        evidenceRevision: '1',
        reviewState: 'reviewed' as const,
        effectiveTime: null,
        locator: { kind: 'structured_record' as const, recordId: 's' },
        content: 'Synthetic',
      },
    ],
    coverage: [],
    conflicts: [],
  },
};

test('opt-in citations use current ID choices without forcing exhaustive length', () => {
  const schema = JSON.parse(JSON.stringify(taskResponseSchema(task, input, true)));
  expect(schema.properties.citations.items.enum).toEqual(['current']);
  expect(schema.properties.citations.minItems).toBeUndefined();
  expect(schema.properties.citations.maxItems).toBeUndefined();
});

test('ordinary tasks retain non-enumerating citation guidance', () => {
  const schema = JSON.parse(
    JSON.stringify(taskResponseSchema({ ...task, constrainCitationIds: false }, input, true)),
  );
  expect(schema.properties.citations.items.enum).toBeUndefined();
});

test('a partial mirror is opt-in and never contributes an additional citation', () => {
  const embeddedResultCitationIds = () => ['current', 'second'];
  const inferred = embeddedResultCitationDecoder({
    ...task,
    embeddedResultCitationIds,
    acceptPartialEmbeddedCitationMirror: true,
  })!;
  const strict = embeddedResultCitationDecoder({ ...task, embeddedResultCitationIds })!;
  const result = { type: 'result', value: 'Synthetic', citations: ['current'] };
  expect(strict(result)).toBe(result);
  expect(inferred(result)).toEqual({ ...result, citations: ['current', 'second'] });
  expect(inferred({ type: 'result', value: 'Synthetic' })).toEqual({
    ...result,
    citations: ['current', 'second'],
  });
  for (const citations of [
    [],
    Array(1),
    [null],
    [{ evidenceId: 'current' }],
    ['current', 'current'],
    ['foreign'],
    ['current', 'second', 'foreign'],
  ]) {
    const invalid = { ...result, citations };
    expect(inferred(invalid)).toBe(invalid);
  }
  const extra = { ...result, extra: true };
  expect(inferred(extra)).toBe(extra);
  expect(
    embeddedResultCitationDecoder({
      ...task,
      embeddedResultCitationIds,
      acceptPartialEmbeddedCitationMirror: true,
      requireAllEvidenceCitations: true,
    }),
  ).toBeUndefined();
});

test('native decoding retains its writer schema and only supplies an absent mirror', () => {
  const exactNested = ['current', 'second'];
  const native = {
    ...task,
    keepResultCitationWire: true as const,
    embeddedResultCitationIds: () => exactNested,
  };
  expect(taskResponseSchema(native, input, true)).toEqual(taskResponseSchema(task, input, true));
  const decode = embeddedResultCitationDecoder(native)!;
  const withoutMirror = { type: 'result', value: 'Synthetic' };
  expect(decode(withoutMirror)).toEqual({
    ...withoutMirror,
    citations: exactNested,
  });
  const suppliedPartial = { ...withoutMirror, citations: ['current'] };
  expect(decode(suppliedPartial)).toBe(suppliedPartial);
});
