import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { literatureCitationsMatch } from '../literatureCitationBinding';
import { legacyTask, structuredConversationTask } from '../task';
import { record } from '../testSupport/structuredPossibilityReportFixture';
import { syntheticAbstract } from '../testSupport/syntheticLiteraturePublication';

const paper: EvidenceItem = {
  sourceKind: 'external_medical',
  sourceId: 'europe-pmc',
  sourceRevision: syntheticAbstract.retrievedAt,
  evidenceId: 'MED:' + syntheticAbstract.recordId,
  evidenceRevision: syntheticAbstract.retrievedAt,
  locator: {},
  effectiveTime: null,
  reviewState: 'unknown',
  content: `Abstract: ${syntheticAbstract.abstract}\nOriginal source: ${syntheticAbstract.originalUrl}`,
};
const owned: TaskResponderInput = {
  request: conversationIntentRequests.possibilities,
  context: { intent: 'possibilities', explicitPossibilityChoice: true },
  evidence: { items: [record, paper], coverage: [], conflicts: [] },
};
const local = {
  evidenceId: record.evidenceId,
  sourceRevision: record.sourceRevision,
  evidenceRevision: record.evidenceRevision,
  span: record.content,
};
const localResult = {
  answerKind: 'grounded',
  answer: 'This synthetic model copy is not shown.',
  localClaims: [local],
};
const verifiedPublication = {
  evidenceId: paper.evidenceId,
  sourceRevision: paper.sourceRevision,
  evidenceRevision: paper.evidenceRevision,
  populationSpan: syntheticAbstract.abstract,
  resultSpan: syntheticAbstract.abstract,
  statisticSpan: '',
  limitationSpan: '',
  measure: 'qualitative',
  value: '',
  confidenceInterval: '',
};
const noLiterature = { ...localResult, literature: [] };

const rejected: ReadonlyArray<[string, JsonObject, TaskResponderInput]> = [
  [
    'an explicit request that needs a paper',
    noLiterature,
    { ...owned, request: '최근 수면 논문을 찾아 설명해 줘.' },
  ],
  [
    'an unowned request context',
    noLiterature,
    { ...owned, context: { intent: 'possibilities' } },
  ],
  [
    'a photo-bound request',
    noLiterature,
    {
      ...owned,
      context: {
        intent: 'possibilities',
        explicitPossibilityChoice: true,
        photoAttachment: true,
      },
    },
  ],
  ['a malformed optional field', { ...localResult, literature: null }, owned],
  [
    'an invalid nonempty paper quotation',
    {
      ...localResult,
      literature: [
        {
          ...verifiedPublication,
          resultSpan: 'A sentence not in the abstract.',
        },
      ],
    },
    owned,
  ],
  [
    'an unadmitted paper identity',
    {
      ...localResult,
      literature: [{ ...verifiedPublication, evidenceId: 'foreign-synthetic' }],
    },
    owned,
  ],
  [
    'a retired local source revision',
    {
      ...noLiterature,
      localClaims: [{ ...local, evidenceRevision: 'retired' }],
    },
    owned,
  ],
  ['no proven local claim', { ...noLiterature, localClaims: [] }, owned],
];

describe.each([
  ['shared result validation', legacyTask],
  ['structured possibility rendering', structuredConversationTask],
] as const)('%s', (_name, task) => {
  test('treats an exact empty optional list like omission for an owned record', () => {
    const omitted = task.validateResult(localResult, owned);
    expect(omitted).toMatchObject({
      status: 'valid',
      value: {
        answer: expect.stringContaining(record.content),
        localReferences: [
          expect.objectContaining({ evidenceId: record.evidenceId }),
        ],
        literatureReferences: [],
      },
    });
    expect(task.validateResult(noLiterature, owned)).toEqual(omitted);
    // An admitted but unrendered publication is still not a valid citation.
    if (omitted.status !== 'valid') throw new Error('Missing owned record.');
    expect(
      literatureCitationsMatch(omitted.value.literatureReferences ?? [], [
        record,
        paper,
      ]),
    ).toBe(false);
  });

  test.each(rejected)('still rejects %s', (_case, value, input) => {
    expect(task.validateResult(value, input).status).toBe(
      'needs_clarification',
    );
  });

  test('keeps an independently verified nonempty publication', () => {
    const result = task.validateResult(
      { ...localResult, literature: [verifiedPublication] },
      owned,
    );
    expect(result).toMatchObject({
      status: 'valid',
      value: {
        literatureReferences: [
          expect.objectContaining({ evidenceId: paper.evidenceId }),
        ],
      },
    });
  });
});
