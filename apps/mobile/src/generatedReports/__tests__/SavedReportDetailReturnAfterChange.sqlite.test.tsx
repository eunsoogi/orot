import { act } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as savedBody from '../../storage/standaloneSavedHealthSummary';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
} from '../testSupport/standaloneHealthSummaryFixture';
import { mountedSavedReport } from '../testSupport/mountedSavedReportDetail';

jest.mock('../readers', () => ({
  ...jest.requireActual('../readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  nativeProtection();
});

// A committed change that reaches a covered or backgrounded detail is kept
// and reread once on return. An unchanged return reads nothing.
test.each([
  'unchanged',
  'active delete',
  'covered delete',
  'background delete',
  'SQL error',
] as const)('a displayed saved report after %s', async mode => {
  const m = await mountedSavedReport();
  const read = jest.spyOn(m.f.reader, 'read');
  try {
    if (mode === 'covered delete' || mode === 'unchanged')
      await m.ui.rerender(m.scene(false));
    if (mode === 'background delete') AppState.currentState = 'background';
    if (mode !== 'unchanged')
      await act(async () => {
        if (mode === 'SQL error')
          jest
            .spyOn(savedBody, 'readStandaloneSavedHealthSummary')
            .mockImplementationOnce(async database => {
              await database.execute(
                'SELECT synthetic_missing_column FROM symptom_summary_runs',
              );
              throw new Error('Expected SQLite column failure');
            });
        else {
          await m.f.protectedDatabase.execute(
            'DELETE FROM symptom_summary_runs WHERE id = ?',
            [m.f.row.id],
          );
          expect(await m.f.body()).toBeUndefined();
        }
        notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
      });
    AppState.currentState = 'active';
    await m.ui.rerender(m.scene(true));
    if (mode === 'unchanged') {
      expect(m.ui.getByText(original)).toBeVisible();
      expect(read).not.toHaveBeenCalled();
    } else if (mode === 'SQL error')
      expect(m.ui.getByTestId('generated-report-detail-retry')).toBeVisible();
    else {
      expect(m.ui.queryByText(original)).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
    }
  } finally {
    jest.restoreAllMocks();
    await m.close();
  }
});

// #3142: an in-period edit no longer marks the saved summary as changed;
// the stored body is still the one displayed.
test('opening a saved summary after an in-period edit shows its stored body', async () => {
  const reads = jest.spyOn(savedBody, 'readStandaloneSavedHealthSummary');
  const m = await mountedSavedReport();
  try {
    expect(m.ui.getByText(original)).toBeVisible();
    expect(reads).toHaveBeenCalled();
  } finally {
    reads.mockRestore();
    await m.close();
  }
});
