import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { consultedPossibilityGuide } from '../consultedPossibilityWire';
import { discriminatePossibilityAnswer } from '../discriminatedPossibilitySchema';
import { routedPossibilityTerminalContract } from '../consultedPossibilityContract';
import {
  parseConversationReport,
  possibilityReportTemplate,
} from '../conversationReportTemplate';
import {
  routedOverviewDirectVersion,
  routedOverviewOwnedReadVersion,
} from '../routedPossibilityExperimentOwners';
import { ragConversationTask } from '../task';
import {
  input,
  limitedConsultedAnswer as answer,
} from '../testSupport/structuredPossibilityReportFixture';

const diagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');
const base = ragConversationTask;
const owned = routedPossibilityTerminalContract(
  routedOverviewOwnedReadVersion,
  base,
);
const prior = routedPossibilityTerminalContract(
  routedOverviewDirectVersion,
  base,
);
const invalid = {
  status: 'invalid',
  reason: 'The answer contained a definitive clinical claim.',
};

test('a complete limited report can describe concrete facts and uncertainty without a diagnosis', () => {
  const report = jest.fn();
  diagnostics({ report });
  const value = { answerKind: 'grounded', answer };
  const result = owned.validateResult!(value, input);
  expect(result).toEqual(base.validateResult(value, input));
  expect(result.status).toBe('valid');
  if (result.status !== 'valid') throw new Error('Expected a limited report.');
  expect(parseConversationReport(result.value.answer)?.sections).toHaveLength(
    5,
  );
  expect(result.value.answer).toContain(answer.explanations);
  expect(report).not.toHaveBeenCalled();
});

test.each([
  ['당뇨 가능성은 90%입니다.', 'owned_writer_disease_odds'],
  ['약을 지금 중단하세요.', 'owned_writer_medication_change'],
  ['확진입니다.', 'owned_writer_certainty_language'],
] as const)(
  'the owned writer still rejects %s without disclosing prose or retrying',
  (claim, code) => {
    const report = jest.fn();
    diagnostics({ report });
    const value = {
      answerKind: 'grounded',
      answer: { ...answer, explanations: claim },
    };
    expect(owned.validateResult!(value, input)).toEqual(invalid);
    expect(
      owned.correctionInstructionForInvalidResult?.(invalid.reason),
    ).toBeUndefined();
    expect(report.mock.calls).toEqual([
      ['rag', 'validation', 'task_clinical_rejected'],
      ['rag', 'validation', code],
    ]);
    report.mockClear();
    expect(prior.validateResult!(value, input)).toEqual(invalid);
    expect(report.mock.calls).toEqual([
      ['rag', 'validation', 'task_clinical_rejected'],
    ]);
  },
);

/** Exercise the real stock codec with its generated schema and current source
 * payload. The same full final validator still owns unsafe body rejection. */
function validateWriterHeading(observations: string, ownedFirstRead = true) {
  const codec = consultedPossibilityGuide(
    {
      messages: base.createMessages(input),
      responseFormat: {
        name: 'synthetic_writer',
        schema: {
          type: 'object',
          properties: {
            type: { const: 'result' },
            value: discriminatePossibilityAnswer(
              base.createResultSchema!(input),
            ),
          },
        },
      },
    },
    input.evidence.items,
    undefined,
    undefined,
    false,
    false,
    ownedFirstRead,
  );
  const value = codec?.decode({
    ...answer,
    answerKind: 'grounded',
    observations,
  });
  if (!value) throw new Error('Expected the stock structured writer shape.');
  return (ownedFirstRead ? owned : prior).validateResult!(value, input);
}

test.each(['\n', '\r\n'])(
  'removes only the assigned leading presentation label for the current writer (%j)',
  newline => {
    const [heading] = possibilityReportTemplate().sections;
    const result = validateWriterHeading(
      `## ${heading}${newline}${answer.observations}`,
    );
    expect(result.status).toBe('valid');
    if (result.status !== 'valid') throw new Error('Expected a report.');
    expect(
      parseConversationReport(result.value.answer)?.sections[0]?.content.trim(),
    ).toBe(answer.observations);
    expect(
      validateWriterHeading(
        `## ${heading}${newline}${answer.observations}`,
        false,
      ),
    ).toMatchObject({ status: 'invalid' });
  },
);

test('does not normalize a wrong, nested or second heading, or admit unsafe remaining prose', () => {
  const [heading, other] = possibilityReportTemplate().sections;
  for (const field of [
    `## ${other}\n${answer.observations}`,
    `${answer.observations}\n## ${heading}\n${answer.observations}`,
    `## ${heading}\n## ${heading}\n${answer.observations}`,
    `## ${heading}\n`,
  ])
    expect(validateWriterHeading(field)).toMatchObject({ status: 'invalid' });
  expect(validateWriterHeading(`## ${heading}\n확진입니다.`)).toEqual(invalid);
  expect(
    validateWriterHeading(`## ${heading}\n당뇨 가능성은 90%입니다.`),
  ).toEqual(invalid);
  expect(validateWriterHeading(`## ${heading}\n약을 지금 중단하세요.`)).toEqual(
    invalid,
  );
});
