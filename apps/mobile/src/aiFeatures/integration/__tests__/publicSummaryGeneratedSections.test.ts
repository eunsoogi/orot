import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { publicSummaryTask } from '../publicSummaryTask';
import { symptomSummaryTask } from '../../../diseaseHypotheses/symptomSummaryTask';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';
import { factorGeneratedPublicSections } from '../publicSummaryGeneratedSections';

function evidenceItem(
  sourceKind: EvidenceItem['sourceKind'],
  evidenceId: string,
): EvidenceItem {
  return {
    sourceKind,
    sourceId: `synthetic-${evidenceId}`,
    sourceRevision: 'source-revision',
    evidenceId,
    evidenceRevision: 'evidence-revision',
    locator: { kind: 'local-evidence', token: evidenceId },
    effectiveTime: null,
    reviewState: 'unknown',
    content: 'Synthetic evidence',
  };
}

const input: TaskResponderInput = {
  request: '건강 기록 요약',
  evidence: {
    items: [
      evidenceItem('external_medical', 'web-result-1'),
      evidenceItem('generated_artifact', 'e1'),
      evidenceItem('generated_artifact', 'e2'),
    ],
    coverage: [],
    conflicts: [],
  },
};
function branch(title: string, ids: string[]) {
  const item = { type: 'string', enum: ids };
  return {
    title,
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'supportingEvidence', 'contraryEvidence'],
    properties: {
      summary: { type: 'string', minLength: 1, maxLength: 1200 },
      supportingEvidence: {
        type: 'array',
        minItems: 1,
        maxItems: 1,
        items: item,
      },
      contraryEvidence: { type: 'array', maxItems: 0, items: item },
    },
  };
}
function mixedSchema() {
  return {
    type: 'object',
    required: ['sections'],
    properties: {
      sections: {
        type: 'array',
        minItems: 1,
        maxItems: 8,
        items: {
          anyOf: [
            branch('PublicMedicalContext', ['web-result-1']),
            branch('GeneratedArtifact', ['e1', 'e2']),
          ],
        },
      },
    },
  };
}

test('factors the equivalent mixed schema without changing the set of possible citation IDs', () => {
  const schema = mixedSchema();
  const result = factorGeneratedPublicSections(schema, input);
  expect(result).toMatchObject({
    properties: {
      sections: {
        minItems: 1,
        maxItems: 8,
        items: {
          properties: {
            summary: { minLength: 1, maxLength: 1200 },
            supportingEvidence: {
              minItems: 1,
              maxItems: 1,
              items: { enum: ['web-result-1', 'e1', 'e2'] },
            },
            contraryEvidence: { maxItems: 0 },
          },
        },
      },
    },
  });
});

test('keeps the exact prior union when offering a contrary item or unmatched source', () => {
  for (const changed of [
    { kind: 'contrary' },
    { kind: 'unmatched' },
    { kind: 'length' },
    { kind: 'required' },
  ]) {
    const schema = mixedSchema();
    const second = schema.properties.sections.items.anyOf[1]!;
    if (changed.kind === 'contrary')
      second.properties.contraryEvidence.maxItems = 1;
    if (changed.kind === 'unmatched')
      second.properties.supportingEvidence.items.enum = ['foreign'];
    if (changed.kind === 'length') second.properties.summary.maxLength = 400;
    if (changed.kind === 'required') second.required.pop();
    expect(factorGeneratedPublicSections(schema as JsonObject, input)).toBe(
      schema,
    );
  }
});

const boundedRoute = {
  budget: { contextProfile: 'analysis_8k' },
  remoteProcessing: true,
  authorizedPublicContext: true,
} as const;

test.each(['compatible', 'incompatible', 'different-transport'] as const)(
  'applies schema and guidance together without changing fallback roles: %s',
  scenario => {
    const native = mixedSchema();
    const portable = mixedSchema();
    if (scenario === 'incompatible') {
      native.properties.sections.items.anyOf[1]!.properties.summary.maxLength = 400;
      portable.properties.sections.items.anyOf[1]!.properties.summary.maxLength = 400;
    }
    if (scenario === 'different-transport')
      portable.properties.sections.maxItems = 7;
    const messages: readonly LanguageModelMessage[] = [
      { role: 'system', content: 'Original additional guidance' },
      {
        role: 'user',
        content: JSON.stringify({
          records: input.evidence.items,
          outputInstructions:
            'Write section titles, summaries, uncertaintyNotes and missingData in Korean.',
        }),
      },
    ];
    const task = publicSummaryTask(
      {
        ...symptomSummaryTask,
        createMessages: () => messages,
        createResultSchema: (_input, jsonPrompt) =>
          jsonPrompt ? portable : native,
      },
      boundedRoute,
    );
    if (scenario === 'compatible') {
      expect(task.createResultSchema?.(input)).not.toEqual(native);
      expect(task.createResultSchema?.(input, true)).toEqual(
        task.createResultSchema?.(input),
      );
      expect(task.createMessages(input)[0]).toBe(messages[0]);
      expect(task.createMessages(input)[1]).not.toBe(messages[1]);
    } else {
      expect(task.createResultSchema?.(input)).toEqual(native);
      expect(task.createResultSchema?.(input, true)).toEqual(portable);
      expect(task.createMessages(input)).toBe(messages);
    }
  },
);
