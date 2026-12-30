import assert from 'node:assert/strict';
import test from 'node:test';
import { validateReminderDiagnosticTrace } from '../ios-test-reminder-trace.mjs';

test('daily rollback export accepts only existing closed error domains and rejects payload fields', () => {
  const runID = '9ae30a38-2911-4555-b5a3-948a6ec879d9';
  const event = {
    runID,
    processID: 1,
    callSequence: 1,
    monotonicNanoseconds: '1',
    stage: 'daily-rollback-reject',
    errorDomain: 'other',
    errorCode: 47,
    ownErrorCase: 'other',
  };
  const line = (value) =>
    JSON.stringify(
      Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))),
    ) + '\n';
  assert.equal(validateReminderDiagnosticTrace(line(event), runID).events, 1);
  for (const extra of [
    { errorDomain: 'private-domain' },
    { userInfo: {} },
    { localizedDescription: 'private' },
    { selectedTime: '23:28' },
    { endpoint: 'private' },
  ]) {
    assert.throws(() => validateReminderDiagnosticTrace(line({ ...event, ...extra }), runID));
  }
});
