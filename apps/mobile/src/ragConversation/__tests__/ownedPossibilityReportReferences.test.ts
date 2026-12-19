import { legacyTask } from '../task';
import { ownedPossibilityFinalGuidance } from '../ownedPossibilityFinalGuidance';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { checkOwnedPossibilityReferences } from '../ownedPossibilityReportReferences';
import { possibilityEvidenceIdentifiersLeak } from '../possibilityEvidenceIdentifierProse';

const source: EvidenceItem = {
  sourceKind: 'personal_record',
  sourceId: 's1',
  sourceRevision: 'sr1',
  evidenceId: 'e1',
  evidenceRevision: 'er1',
  locator: { kind: 'local-evidence', token: 'e1' },
  effectiveTime: null,
  reviewState: 'unknown',
  content: '정확한 원문 e1 입니다.',
};
const input = {
  request: 'synthetic',
  evidence: { items: [source], coverage: [], conflicts: [] },
};
const body = { observations: '“정확한 원문 e1 입니다.”' };
const value = {
  answerKind: 'grounded',
  answer: body,
  supportingEvidenceIds: ['e1'],
};

test('binding removes only separate duplicate metadata and preserves exact verified quotation bytes', () => {
  const report = checkOwnedPossibilityReferences(value, input, [source]);
  expect(report).toEqual({ value: { answerKind: 'grounded', answer: body } });
  expect(
    possibilityEvidenceIdentifiersLeak(
      body.observations,
      input.evidence.items,
      [source],
    ),
  ).toBe(false);
  expect(
    possibilityEvidenceIdentifiersLeak(
      '보고서에 e1 표시',
      input.evidence.items,
      [source],
    ),
  ).toBe(true);
});
test.each<JsonObject>([
  {},
  { supportingEvidenceIds: [] },
  { supportingEvidenceIds: ['e-foreign'] },
  { supportingEvidenceIds: ['e1', 'e1'] },
])('rejects missing, foreign or duplicate report-level bindings (%o)', slot => {
  expect(
    checkOwnedPossibilityReferences(
      { answerKind: 'grounded', answer: body, ...slot },
      input,
      [source],
    ),
  ).toBeUndefined();
});
test('rejects substituted outer locator, revision, or ambiguous same-aliased rows', () => {
  expect(
    checkOwnedPossibilityReferences(value, input, [
      { ...source, evidenceRevision: 'changed' },
    ]),
  ).toBeUndefined();
  expect(
    checkOwnedPossibilityReferences(value, input, [
      { ...source, locator: { kind: 'local-evidence', token: 'wrong' } },
    ]),
  ).toBeUndefined();
  expect(
    checkOwnedPossibilityReferences(
      value,
      { ...input, evidence: { ...input.evidence, items: [source, source] } },
      [source],
    ),
  ).toBeUndefined();
});

test('v103 typed instructions remain byte-exact; v104 selects only its own evidence rule', () => {
  const task = { ...legacyTask, systemPrompt: 'Stock system prefix.' };
  const old = ownedPossibilityFinalGuidance(task, true, () => true, false);
  const fresh = ownedPossibilityFinalGuidance(task, true, () => true, true);
  const expected =
    'Stock system prefix. For a grounded result, write all five report fields as nonblank Korean body text. No Markdown headings or repeated section labels. Describe observed facts, tentative explanations, supporting or contrary evidence, unknowns, and questions for a clinician. State uncertainty instead of inventing facts. Put unique supplied evidence IDs only in citations, never in report prose.';
  expect(old.structuredStagedSystemPrompt?.(input)).toBe(expected);
  expect(fresh.structuredStagedSystemPrompt?.(input)).toContain(
    'value.supportingEvidenceIds and in outer citations',
  );
  expect(fresh.structuredStagedSystemPrompt?.(input)).not.toContain(
    'only in citations',
  );
});
