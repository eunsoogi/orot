import { embeddedResultCitationDecoder } from '../src/multiAgent/citationSchema';
import { taskResponseSchema } from '../src/multiAgent/protocol';
import type { TaskResponderContract, TaskResponderInput } from '../src';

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

test('derived citations disappear from the writer schema without weakening the legacy decoder', () => {
  const exactNested = ['current', 'second'];
  const native = {
    ...task,
    embeddedResultCitationIds: () => exactNested,
  };
  const schema = JSON.parse(JSON.stringify(taskResponseSchema(native, input, true)));
  expect(schema.required).toEqual(['type', 'value']);
  expect(Object.keys(schema.properties)).toEqual(['type', 'value']);
  const compatible = JSON.parse(
    JSON.stringify(
      taskResponseSchema({ ...native, acceptPartialEmbeddedCitationMirror: true }, input, true),
    ),
  );
  expect(compatible.required).toEqual(['type', 'value']);
  expect(compatible.properties.citations).toBeDefined();
  const exhaustive = JSON.parse(
    JSON.stringify(
      taskResponseSchema({ ...native, requireAllEvidenceCitations: true }, input, true),
    ),
  );
  expect(exhaustive.required).toEqual(['type', 'value', 'citations']);
  const decode = embeddedResultCitationDecoder(native)!;
  const withoutMirror = { type: 'result', value: 'Synthetic' };
  expect(decode(withoutMirror)).toEqual({
    ...withoutMirror,
    citations: exactNested,
  });
  const suppliedPartial = { ...withoutMirror, citations: ['current'] };
  expect(decode(suppliedPartial)).toBe(suppliedPartial);
});

test('a live app-owned consulted source supplies only an absent or empty redundant mirror', () => {
  const appOwnedConsultedCitationIds = jest.fn((_value: unknown, supplied: TaskResponderInput) =>
    supplied === input ? ['current'] : undefined,
  );
  const owned = { ...task, appOwnedConsultedCitationIds };
  const schema = taskResponseSchema(owned, input, true);
  expect(schema.required).toEqual(['type', 'value']);
  expect(schema.properties).toHaveProperty(
    'citations.description',
    expect.stringContaining('exact sole consulted source'),
  );
  const decode = embeddedResultCitationDecoder(owned, input)!;
  const body = { type: 'result', value: 'Synthetic' };
  expect(decode(body)).toEqual({ ...body, citations: ['current'] });
  expect(decode({ ...body, citations: [] })).toEqual({
    ...body,
    citations: ['current'],
  });
  for (const citations of [['foreign'], ['current', 'current'], [null], 'current']) {
    const supplied = { ...body, citations };
    expect(decode(supplied)).toBe(supplied);
  }
  const noProof = { ...body, citations: [] };
  expect(embeddedResultCitationDecoder(owned)!(noProof)).toBe(noProof);
  expect(
    embeddedResultCitationDecoder({ ...owned, requireAllEvidenceCitations: true }, input),
  ).toBeUndefined();
});
