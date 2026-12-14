import type { JsonObject } from '@orot/model-runtime';
import {
  answer,
  record,
  input,
} from '../testSupport/structuredPossibilityReportFixture';
import { render, screen } from '@testing-library/react-native';
import { ragConversationTask, legacyTask } from '../task';
import { restoreConversationTask } from '../conversationTaskVersions';
import { requestsPossibilityReport } from '../structuredPossibilityReport';
import {
  possibilityReportTemplate,
  parseConversationReport,
} from '../conversationReportTemplate';
import { ConversationMessage } from '../ConversationMessage';
import { conversationRestoredMessages } from '../conversationRestoredMessages';
import { t } from '../../i18n';

test('app-owned routes get a structured contract; identical composer wording cannot opt in', () => {
  expect(requestsPossibilityReport(input)).toBe(true);
  expect(
    requestsPossibilityReport({
      request: t('conversationIntent.possibilities'),
      context: { intent: 'possibilities' },
    }),
  ).toBe(true);
  expect(requestsPossibilityReport({ ...input, request: 'What else?' })).toBe(
    false,
  );
  const previous = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '17',
  });
  expect(
    previous?.createResultSchema?.({ ...input, context: [] }),
  ).toHaveProperty('properties.answer.anyOf');
  const schema = ragConversationTask.createResultSchema!(input);
  expect(schema).toHaveProperty('properties.answer.anyOf');
  const message = ragConversationTask.createMessages(input)[0]!;
  if (message.role !== 'user') throw new Error('Expected task input');
  expect(JSON.parse(message.content as string).answerTemplate.format).toContain(
    'must be an object',
  );
  const ordinaryInput = {
    ...input,
    request: input.request,
    context: { intent: 'conversation' },
  };
  const legacySchema = legacyTask.createResultSchema!(input);
  expect(ragConversationTask.createResultSchema!(ordinaryInput)).toEqual({
    ...legacySchema,
    required: [...(legacySchema.required as readonly string[]), 'a2uiFrames'],
    properties: {
      ...(legacySchema.properties as JsonObject),
      a2uiFrames: {
        type: 'array',
        items: { type: 'string' },
        maxItems: 12,
        description: expect.stringContaining('A2UI 1.0'),
      },
    },
  });
  expect(schema).not.toHaveProperty('properties.a2uiFrames');
  const ordinaryMessage = ragConversationTask.createMessages(ordinaryInput)[0]!;
  if (ordinaryMessage.role !== 'user') throw new Error('Expected task input');
  expect(JSON.parse(ordinaryMessage.content as string)).not.toHaveProperty(
    'answerTemplate',
  );
});

test('structured output is converted to app-owned headings, retained identically and rendered as report sections', async () => {
  const validated = ragConversationTask.validateResult(
    { answerKind: 'grounded', answer },
    input,
  );
  expect(validated.status).toBe('valid');
  if (validated.status !== 'valid') throw new Error('Expected report');
  expect(
    parseConversationReport(validated.value.answer)?.sections.map(s =>
      s.content.trim(),
    ),
  ).toEqual(Object.values(answer));
  expect(parseConversationReport(validated.value.answer)?.title).toBe(
    possibilityReportTemplate().title,
  );
  const messages = conversationRestoredMessages(
    [
      {
        question: input.request,
        answer: validated.value.answer,
        citations: [],
        entryIntent: 'possibilities',
      },
    ],
    [[]],
    () => -1,
  );
  await render(
    <ConversationMessage
      message={messages[1]!}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  expect(screen.getAllByRole('header').map(n => n.props.children)).toEqual([
    '질병 가능성',
    ...possibilityReportTemplate().sections,
  ]);
  for (const text of Object.values(answer))
    expect(screen.getByText(text, { exact: false })).toBeTruthy();
});

test.each([
  { answerKind: 'grounded', answer: 'Unstructured grounded answer.' },
  { answerKind: 'grounded', answer: { ...answer, unknowns: '' } },
  {
    answerKind: 'grounded',
    answer: { ...answer, nextSteps: '약물 용량을 늘리세요.' },
  },
])(
  'does not silently publish an invalid structured result or bypass clinical validation',
  value => {
    expect(ragConversationTask.validateResult(value, input).status).toBe(
      'invalid',
    );
  },
);

test('clarification stays plain, and old v14 checkpoints keep their exact prose contract', () => {
  expect(
    ragConversationTask.validateResult(
      { answerKind: 'conversation', answer: '어떤 내용을 원하시나요?' },
      input,
    ),
  ).toMatchObject({
    status: 'valid',
    value: { answer: '어떤 내용을 원하시나요?' },
  });
  const old = restoreConversationTask({
    taskType: legacyTask.taskType,
    taskVersion: '14',
  })!;
  expect(old.taskVersion).toBe('14');
  expect(old.createMessages(input)).toEqual(legacyTask.createMessages(input));
  const schema = legacyTask.createResultSchema!(input);
  const properties = schema.properties as JsonObject;
  expect(old.createResultSchema!(input)).toEqual({
    ...schema,
    properties: {
      ...properties,
      answer: { ...(properties.answer as JsonObject), maxLength: 4000 },
    },
  });
  expect(
    old.validateResult(
      { answerKind: 'grounded', answer: 'Synthetic prose.' },
      input,
    ).status,
  ).toBe('valid');
});

test('exact-source composition gets a report without resurrecting discarded model claims', () => {
  const validated = ragConversationTask.validateResult(
    {
      answerKind: 'grounded',
      answer: 'Discarded unsupported prose',
      localClaims: [
        {
          evidenceId: record.evidenceId,
          sourceRevision: record.sourceRevision,
          evidenceRevision: record.evidenceRevision,
          span: record.content,
        },
      ],
    },
    input,
  );
  expect(validated.status).toBe('valid');
  if (validated.status !== 'valid') throw new Error('Expected report');
  const report = parseConversationReport(validated.value.answer)!;
  expect(report.sections).toHaveLength(1);
  expect(report.sections[0]!.content).toContain(record.content);
  expect(validated.value.answer).not.toContain('Discarded');
});

test('literal source headings cannot reclassify or drop source content', () => {
  const source = {
    ...record,
    content: `Synthetic source text\n## ${t('conversationTemplate.possibilities.records')}\nAnother literal source heading`,
  };
  const validated = ragConversationTask.validateResult(
    {
      answerKind: 'grounded',
      answer: '',
      localClaims: [
        {
          evidenceId: source.evidenceId,
          sourceRevision: source.sourceRevision,
          evidenceRevision: source.evidenceRevision,
          span: source.content,
        },
      ],
    },
    { ...input, evidence: { ...input.evidence, items: [source] } },
  );
  if (validated.status !== 'valid') throw new Error('Expected source report');
  const report = parseConversationReport(validated.value.answer)!;
  expect(report.sections).toHaveLength(1);
  expect(report.sections[0]!.title).toBe(
    t('conversationTemplate.possibilities.verifiedSources'),
  );
  expect(report.sections[0]!.content).toContain(source.content);
});
