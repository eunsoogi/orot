import { clarificationMessageFromValidation } from '../src/multiAgent/clarificationResult';
import { clarificationMessageFromValidation as taskClarificationMessage } from '../src/multiAgent/taskClarification';
import type { TaskResultValidation } from '../src/multiAgent/contracts';

type Case = [string, TaskResultValidation<unknown>, string | undefined];

const cases: Case[] = [
  [
    'preserves direct validation copy without trimming',
    { status: 'needs_clarification', message: '  확인해 주세요.  ' },
    '  확인해 주세요.  ',
  ],
  ['preserves direct blank validation copy', { status: 'needs_clarification', message: '' }, ''],
  [
    'preserves approved embedded copy without trimming',
    {
      status: 'valid',
      value: { status: 'needs_clarification', message: '  다시 확인해 주세요. ' },
    },
    '  다시 확인해 주세요. ',
  ],
  [
    'does not project whitespace-only embedded copy',
    { status: 'valid', value: { status: 'needs_clarification', message: ' \t\n ' } },
    undefined,
  ],
  [
    'ignores non-string embedded copy',
    { status: 'valid', value: { status: 'needs_clarification', message: 3 } },
    undefined,
  ],
  [
    'ignores another result discriminant',
    { status: 'valid', value: { status: 'complete', message: 'unapproved' } },
    undefined,
  ],
  [
    'ignores array payload even when it has lookalike properties',
    {
      status: 'valid',
      value: Object.assign([], { status: 'needs_clarification', message: 'unapproved' }),
    },
    undefined,
  ],
  ['ignores null', { status: 'valid', value: null }, undefined],
];

it.each(cases)('%s', (_description, validation, expected) => {
  expect(clarificationMessageFromValidation(validation)).toBe(expected);
  expect(taskClarificationMessage(validation)).toBe(expected);
});
