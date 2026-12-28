import '../../../test-support/mocks/conversationExecution';
import type { MultiAgentRunResult } from '@orot/agent-runtime';
import {
  armPossibilityAttempt,
  hasPossibilityCreationSeal,
  storePossibilityOriginal,
} from '../../conversationTools/possibilityOriginalReceipt';
import {
  conversationPossibilityRetention,
  possibilityCommit,
} from '../../aiFeatures/integration/conversationPossibilityRetention';
import { isPossibilityReport } from '../conversationReportPresentation';
import { possibilityReportTemplate } from '../conversationReportTemplate';
import { conversationWorkflowOutcome } from '../conversationWorkflowOutcome';
import { runRagConversationTurn } from '../service';
import type { GroundedRagAnswer } from '../task';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import {
  answer,
  record,
} from '../testSupport/structuredPossibilityReportFixture';

function shapedReportText(overrides: Partial<typeof answer> = {}) {
  const template = possibilityReportTemplate();
  const merged = { ...answer, ...overrides };
  const bodies = [
    merged.observations,
    merged.explanations,
    merged.evidence,
    merged.unknowns,
    merged.nextSteps,
  ];
  return (
    `# ${template.title}\n\n` +
    bodies.map((body, i) => `## ${template.sections[i]}\n${body}`).join('\n\n')
  );
}

test('non-routed follow-up prose with report headings is never promoted to a report card', async () => {
  const f = fixture();
  const question = '어제 심박 기록만 간단히 정리해 줘.';
  const shapedProse = shapedReportText();
  f.generate.mockReset().mockResolvedValue(
    response({
      type: 'result',
      value: { answerKind: 'grounded', answer: shapedProse },
      citations: ['synthetic-evidence'],
    }),
  );
  const outcome = await runRagConversationTurn({
    ...f.options,
    question,
    entryIntent: 'possibilities',
    authoredCurrentRequest: true,
  });
  expect(outcome.status).toBe('answer');
  if (outcome.status !== 'answer') throw new Error('Expected grounded reply');
  expect(hasPossibilityCreationSeal(outcome, question)).toBe(false);
  const retained = conversationPossibilityRetention(
    outcome,
    question,
    [
      {
        reference: record,
        records: [
          {
            kind: 'health_observation',
            id: record.evidenceId,
            revision: record.evidenceRevision,
          },
        ],
      },
    ],
    [record],
    true,
  );
  expect(retained).toEqual({ possibilityConversationOnly: true });
  const candidate = {
    question,
    answer: outcome.answer,
    entryIntent: 'possibilities' as const,
    providerId: 'synthetic',
    modelId: 'synthetic',
    sources: [],
    citations: [record],
    ...retained,
  };
  expect(isPossibilityReport(candidate)).toBe(false);
  expect(possibilityCommit(candidate)).toEqual({
    possibilityConversationOnly: true,
  });
});

test('lost-seal resumed run rejects forbidden clinical claims and never seals live unsealed output', async () => {
  const f = fixture();
  const question = '최근 기록으로 질병 가능성 보고서를 작성해 줘.';
  const context: Record<string, unknown> = {
    intent: 'possibilities',
    authoredCurrentRequest: true,
    typedPossibilityReport: true,
  };
  const attempt = armPossibilityAttempt(context, question)!;
  const makeRunResult = (
    text: string,
  ): MultiAgentRunResult<GroundedRagAnswer> => ({
    status: 'result',
    value: { answerKind: 'grounded', answer: text },
    citations: [record],
    coverage: [],
    checkpoint: {
      evidenceReferences: [record],
      initialSearchStatus: 'completed',
    } as unknown as MultiAgentRunResult<GroundedRagAnswer>['checkpoint'],
  });
  // Prohibited definitive diagnosis + medication escalation must fail re-validation.
  const unsafeText = shapedReportText({
    explanations:
      '고혈압으로 확정 진단됩니다. 지금 바로 약물 용량을 두 배로 늘리세요.',
  });
  const unsafeOutcome = await conversationWorkflowOutcome(
    makeRunResult(unsafeText),
    { workflow: f.options.workflow, resumed: true },
    undefined,
    attempt,
  );
  expect(unsafeOutcome.status).toBe('answer');
  if (unsafeOutcome.status !== 'answer') throw new Error('Expected answer');
  expect(hasPossibilityCreationSeal(unsafeOutcome, question)).toBe(false);

  // Live run without validator seal must never be promoted by headings alone.
  const safeText = shapedReportText();
  const liveUnsealed = await conversationWorkflowOutcome(
    makeRunResult(safeText),
    { workflow: f.options.workflow },
    undefined,
    attempt,
  );
  expect(liveUnsealed.status).toBe('answer');
  if (liveUnsealed.status !== 'answer') throw new Error('Expected answer');
  expect(hasPossibilityCreationSeal(liveUnsealed, question)).toBe(false);

  // Valid lost-seal resumed run passes clinical + structural re-validation as an unproved card.
  const resumedSafe = await conversationWorkflowOutcome(
    makeRunResult(safeText),
    { workflow: f.options.workflow, resumed: true },
    undefined,
    attempt,
  );
  expect(resumedSafe.status).toBe('answer');
  if (resumedSafe.status !== 'answer') throw new Error('Expected answer');
  expect(hasPossibilityCreationSeal(resumedSafe, question)).toBe(true);
  expect(
    storePossibilityOriginal(resumedSafe, question, false, true),
  ).toBeUndefined();
});
