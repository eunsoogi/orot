import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
  recentSummary as recent,
  standaloneHealthSummaryFixture as fixture,
} from '../testSupport/standaloneHealthSummaryFixture';

beforeEach(() => {
  nativeProtection();
});
test.each([
  'rewrite-and-restore',
  'replace',
  'delete',
  'unclassified-first',
  'clean-replace',
] as const)('body trust never survives %s', async mode => {
  const f = await fixture();
  try {
    // A directly cited row; a row only inside the period changes nothing.
    await f.cite();
    const bytes = await f.body();
    if (mode === 'unclassified-first') {
      await f.database.execute(
        'INSERT INTO conversation_invalid_summaries VALUES (?)',
        [f.row.id],
      );
      await f.revise(83);
    } else if (mode === 'clean-replace') {
      await f.database.execute(
        'INSERT OR REPLACE INTO symptom_summary_runs SELECT * FROM symptom_summary_runs WHERE id=?',
        [f.row.id],
      );
    } else {
      await f.revise(86);
      expect(await f.read()).not.toBeNull();
      if (mode === 'rewrite-and-restore') {
        await f.database.execute(
          "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.analysis.hypotheses[0].summary','changed') WHERE id=?",
          [f.row.id],
        );
        await f.database.execute(
          'UPDATE symptom_summary_runs SET result_json=? WHERE id=?',
          [bytes!, f.row.id],
        );
      }
      if (mode === 'replace')
        await f.database.execute(
          'INSERT OR REPLACE INTO symptom_summary_runs SELECT * FROM symptom_summary_runs WHERE id=?',
          [f.row.id],
        );
      if (mode === 'delete')
        await f.database.execute(
          'DELETE FROM symptom_summary_runs WHERE id=?',
          [f.row.id],
        );
    }
    expect(await recent(f)).toBeUndefined();
    expect(await f.read()).toBeNull();
    expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test.each([
  'a changed origin',
  'a missing older receipt',
  'a deleted source',
  'a reinserted source',
] as const)(
  'an observed source change keeps the saved text with %s',
  async mode => {
    const f = await fixture();
    try {
      await f.cite();
      if (mode === 'a missing older receipt')
        await f.database.execute(
          'DELETE FROM standalone_summary_body_receipts WHERE summary_id=?',
          [f.row.id],
        );
      await f.revise(86);
      if (mode === 'a changed origin')
        await f.database.execute(
          "UPDATE health_observations SET payload_json=json_set(payload_json,'$.provenance.source.sourceIdentifier','updated-source') WHERE id=?",
          [f.inside.id],
        );
      if (mode === 'a deleted source')
        await f.repository.delete('health_observation', f.inside.id);
      if (mode === 'a reinserted source')
        await f.database.execute(
          'INSERT OR REPLACE INTO health_observations SELECT * FROM health_observations WHERE id=?',
          [f.inside.id],
        );
      expect(await recent(f)).toBeDefined();
      expect(JSON.stringify(await f.read())).toContain(original);
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);
test('a lock during the selected historical read does not retire it', async () => {
  const f = await fixture();
  const native = nativeProtection();
  try {
    await f.cite();
    await f.revise(84);
    const controller = new AbortController();
    const lost = jest.fn(() => controller.abort());
    const reading = f.read(controller.signal, lost);
    await act(() => native.lock());
    expect(lost).not.toHaveBeenCalled();
    expect(await reading).not.toBeNull();
    // No app-side protection witness is asked.
    expect(native.verify).not.toHaveBeenCalled();
    expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('the mounted Records destination retains a historical result during a native lock', async () => {
  const f = await fixture();
  const native = nativeProtection();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  try {
    await f.cite();
    await f.revise(85);
    jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
    const ui = await render(
      <NavigationMotionContext.Provider value>
        <GeneratedReportDetailDestination active row={f.row} />
      </NavigationMotionContext.Provider>,
    );
    try {
      expect(await ui.findByText(original)).toBeVisible();
      await act(() => native.lock());
      expect(ui.getByText(original)).toBeVisible();
      expect(ui.queryByText(copy.unavailable)).toBeNull();
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
    } finally {
      await ui.unmount();
    }
  } finally {
    AppState.currentState = previous;
    f.close();
  }
});

// #3142: editing or deleting a row that only falls inside the summary period
// keeps the saved Summary row and its body.
test.each(['edit', 'delete'] as const)(
  'an in-period %s keeps the saved Summary row',
  async mode => {
    const f = await fixture();
    try {
      const bytes = await f.body();
      if (mode === 'edit') await f.revise(86);
      else await f.repository.delete('health_observation', f.inside.id);
      expect(await f.body()).toBe(bytes);
      expect(await recent(f)).toBeDefined();
    } finally {
      f.close();
    }
  },
);
