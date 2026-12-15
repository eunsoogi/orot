import {
  diseasePublicContextTaskForBudget,
  diseaseTaskWithPublicContext,
} from '../diseaseTaskWithPublicContext';
import {
  evidence,
  hypothesis,
  reference,
} from '../../../diseaseHypotheses/testSupport/taskTestSupport';

test('requires local support for a personal possibility and suppresses an unsupported preview', () => {
  const external = {
    ...reference,
    sourceKind: 'external_medical' as const,
    sourceId: 'public-web',
  };
  const externalEvidence = {
    ...evidence,
    items: [{ ...external, content: 'General health information' }],
  };
  const value = {
    hypotheses: [hypothesis({ supportingEvidence: [external] })],
  };
  const context = {
    request: '가능성을 살펴봐 주세요',
    evidence: externalEvidence,
  };
  expect(
    diseaseTaskWithPublicContext.validateResult(value, context).status,
  ).toBe('invalid');
  expect(
    diseaseTaskWithPublicContext.projectStreamedText(
      JSON.stringify({ value }),
      context,
    ),
  ).toBeUndefined();
  expect(
    diseaseTaskWithPublicContext.validateResult(
      { hypotheses: [hypothesis()] },
      { ...context, evidence },
    ).status,
  ).toBe('valid');
});

test('compacts only the bounded Disease instruction without replacing its evidence contract', () => {
  const original = diseasePublicContextTaskForBudget({});
  const compact = diseasePublicContextTaskForBudget({
    contextProfile: 'analysis_8k',
  });
  expect(original).toBe(diseaseTaskWithPublicContext);
  expect(compact.systemPrompt.length).toBeLessThan(
    original.systemPrompt.length,
  );
  const input = { request: '가능성을 살펴봐 주세요', evidence };
  expect(compact).toEqual({
    ...original,
    systemPrompt: compact.systemPrompt,
    createMessages: compact.createMessages,
    stageNativeInitialReadOnBudgetOverflow: true,
    stageNativeRevisionOnBudgetOverflow: true,
    compactPortableResultInstructions:
      expect.stringContaining('their unique union'),
    nativeToolDescriptions: expect.any(Object),
  });
  const [originalMessage] = original.createMessages(input);
  const [compactMessage] = compact.createMessages(input);
  if (
    !originalMessage ||
    originalMessage.role === 'tool' ||
    typeof originalMessage.content !== 'string' ||
    !compactMessage ||
    compactMessage.role === 'tool' ||
    typeof compactMessage.content !== 'string'
  )
    throw new Error('Expected string report inputs');
  const { outputInstructions, ...sourcePayload } = JSON.parse(
    originalMessage.content,
  );
  expect(outputInstructions).toContain('exact evidenceId');
  expect(JSON.parse(compactMessage.content)).toEqual(sourcePayload);
  expect(compact.validateResult({ hypotheses: [hypothesis()] }, input)).toEqual(
    original.validateResult({ hypotheses: [hypothesis()] }, input),
  );
});
