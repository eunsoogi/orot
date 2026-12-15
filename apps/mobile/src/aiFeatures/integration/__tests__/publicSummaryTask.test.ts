import { publicSummaryTask } from '../publicSummaryTask';
import { symptomSummaryTask } from '../../../diseaseHypotheses/symptomSummaryTask';
import { evidence } from '../../../diseaseHypotheses/testSupport/taskTestSupport';

test('preserves factual record instructions and distinguishes web explanations from papers', () => {
  const task = publicSummaryTask(symptomSummaryTask);
  expect(task.requiredToolEvidenceKinds).toEqual(
    symptomSummaryTask.requiredToolEvidenceKinds,
  );
  expect(task.systemPrompt).toContain('model-generated explanation');
  expect(task.systemPrompt).toContain('not an original publication');
  expect(task.systemPrompt).not.toContain(
    'Cite only retrieved publications for medical context',
  );
  const messages = task.createMessages({ request: '건강 요약', evidence });
  expect(
    messages.some(
      message =>
        message.role === 'system' &&
        typeof message.content === 'string' &&
        message.content.includes('never as an original paper'),
    ),
  ).toBe(true);
});

const publicRoute = {
  budget: { contextProfile: 'analysis_8k' },
  remoteProcessing: true,
  authorizedPublicContext: true,
} as const;

test('bounded public generation retains exact evidence and the shared output validator', () => {
  const task = publicSummaryTask(symptomSummaryTask, publicRoute);
  const input = { request: '건강 요약', evidence };
  expect(task.createMessages(input)).toEqual(
    symptomSummaryTask.createMessages(input),
  );
  expect(task.requiredToolEvidenceKinds).toEqual(
    symptomSummaryTask.requiredToolEvidenceKinds,
  );
  expect(task.nativeToolResultMode).toBe(
    symptomSummaryTask.nativeToolResultMode,
  );
  const compactSchema = task.createResultSchema?.(input);
  const originalSchema = symptomSummaryTask.createResultSchema?.(input);
  const omitDescriptions = (_key: string, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter(([key]) => key !== 'description'),
        )
      : value;
  expect(JSON.stringify(compactSchema)).toBe(
    JSON.stringify(originalSchema, omitDescriptions),
  );
  expect(task.validateResult).toBe(symptomSummaryTask.validateResult);
  expect(task.systemPrompt).toContain('not a publication');
  expect(task.systemPrompt).toContain(
    'do not copy English titles or abstracts',
  );
  expect(task.systemPrompt).toContain(
    'at most 500 characters across all notes',
  );
  expect(task.systemPrompt).toContain(
    'never private identifiers or record text',
  );
});

test.each([
  { ...publicRoute, remoteProcessing: false, authorizedPublicContext: false },
  { ...publicRoute, remoteProcessing: false },
  { ...publicRoute, authorizedPublicContext: false },
  {
    ...publicRoute,
    budget: { ...publicRoute.budget, contextWindowTokens: 4096 },
  },
  { ...publicRoute, providerWindowTokens: 4096 },
  { ...publicRoute, providerWindowTokens: Number.NaN },
])(
  'keeps the original schema and role order outside the 8K public route',
  route => {
    const original = publicSummaryTask(symptomSummaryTask);
    const task = publicSummaryTask(symptomSummaryTask, route);
    const input = { request: '건강 요약', evidence };
    expect(task.systemPrompt).toBe(original.systemPrompt);
    expect(task.createMessages(input)).toEqual(original.createMessages(input));
    expect(task.createResultSchema).toBe(original.createResultSchema);
    expect(task.resultSchema).toBe(original.resultSchema);
    expect(task.validateResult).toBe(original.validateResult);
  },
);
