import { ReadRecordDeletedError } from '../../storage/conversationWaitingReads';
import { conversationRunFailure } from '../conversationRunFailure';

jest.mock('../../providers/diagnostics', () => ({
  providerDiagnostic: jest.fn(),
}));

const live = () => new AbortController().signal;

test.each([
  [new Error('Workflow checkpoint changed.'), 'workflow', 'unavailable'],
  [
    new Error('Original continuation owner unavailable.'),
    'workflow',
    'unavailable',
  ],
  [new Error('Synthetic read failure.'), 'data', 'retrieval_failed'],
  [new ReadRecordDeletedError(), 'workflow', 'read_record_deleted'],
] as const)('maps %s in the %s stage to %s', (error, stage, kind) => {
  expect(conversationRunFailure(error, live(), stage)).toEqual({
    status: 'failure',
    kind,
  });
});

test('a stopped request stays cancelled even when its work failed', () => {
  expect(
    conversationRunFailure(
      new Error('Synthetic read failure.'),
      AbortSignal.abort(),
      'workflow',
    ),
  ).toEqual({ status: 'failure', kind: 'cancelled' });
});
