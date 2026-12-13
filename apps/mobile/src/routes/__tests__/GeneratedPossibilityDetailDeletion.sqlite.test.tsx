import { installReportProtection } from '../testSupport/reportProtection';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../generatedReports/readers';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';

jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const question = 'Synthetic authored symptom question';
const answer = 'Synthetic saved Possibility answer';
const action = 'generated-material-detail-delete';

test('a linked request stays read-only even when the saved answer has citations', async () => {
  AppState.currentState = 'active';
  const fixture = await setup();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await fixture.save('target', {
      question,
      answer,
      sources: [fixture.personal],
      citations: [fixture.personal.reference],
      entryIntent: 'possibilities',
    });
    await fixture.db.execute(
      "INSERT INTO conversation_request_sources(request_id,source_id) VALUES('target','synthetic-source')",
    );
    await fixture.save('peer', {
      question: 'Synthetic distinct authored peer',
      entryIntent: 'possibilities',
    });
    await fixture.save('hidden', {
      sessionId: 'foreign',
      entryIntent: 'possibilities',
    });
    await fixture.storage.hideSession('foreign', 0);
    jest
      .mocked(openGeneratedReportReader)
      .mockResolvedValue(
        createGeneratedReportReader(
          fixture.db,
          undefined,
          db => db === fixture.db,
        ),
      );
    await renderRecordsRouteTest();
    await fireEvent.press(screen.getByTestId('records-open-generated-reports'));
    const target = await screen.findByTestId(
      'generated-report-conversation:target',
    );
    expect(target.props.accessibilityActions).toContainEqual(
      expect.objectContaining({ name: 'remove-catalog-material' }),
    );
    expect(
      screen.queryByTestId('generated-report-conversation:hidden'),
    ).toBeNull();
    expect(await fixture.display(['target'])).toMatchObject([
      { question, answer },
    ]);
    const records = await fixture.db.execute(
      'SELECT * FROM health_observations ORDER BY id',
    );
    const peers = await fixture.display(['peer']);
    await fireEvent.press(target);
    await waitFor(() => expect(screen.getByText(answer)).toBeVisible());
    expect(screen.queryByTestId(action)).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    expect(await fixture.display(['target'])).toMatchObject([
      { question, answer },
    ]);
    expect(
      (
        await fixture.db.execute(
          "SELECT question FROM conversation_requests WHERE id='target'",
        )
      ).rows,
    ).toEqual([{ question }]);
    expect(
      await fixture.db.execute('SELECT * FROM health_observations ORDER BY id'),
    ).toEqual(records);
    expect(await fixture.display(['peer'])).toEqual(peers);
  } finally {
    await cleanup();
    fixture.close();
    jest.restoreAllMocks();
  }
});

test('an unowned Conversation Possibility detail has no Delete capability', async () => {
  AppState.currentState = 'active';
  const fixture = await setup();
  try {
    await fixture.save('target', {
      question,
      answer,
      entryIntent: 'possibilities',
    });
    jest
      .mocked(openGeneratedReportReader)
      .mockResolvedValue(createGeneratedReportReader(fixture.db));
    await renderRecordsRouteTest();
    await fireEvent.press(screen.getByTestId('records-open-generated-reports'));
    await fireEvent.press(
      await screen.findByTestId('generated-report-conversation:target'),
    );
    await waitFor(() => expect(screen.getByText(answer)).toBeVisible());
    expect(screen.queryByTestId(action)).toBeNull();
    expect(await fixture.display(['target'])).toMatchObject([
      { question, answer },
    ]);
  } finally {
    await cleanup();
    fixture.close();
    jest.restoreAllMocks();
  }
});

test('the owned standalone Possibility still deletes from the same shared detail action', async () => {
  AppState.currentState = 'active';
  const fixture = await setup();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { restore } = installReportProtection();
  const narrative = 'Synthetic original Possibility narrative';
  try {
    await fixture.summaryStorage.append({
      ...fixture.saved,
      id: 'standalone',
      analysis: {
        hypotheses: fixture.saved.analysis.hypotheses.map(hypothesis => ({
          ...hypothesis,
          title: 'Synthetic Possibility',
          summary: narrative,
          uncertainty: 'Synthetic uncertainty, not a diagnosis.',
        })),
      },
    });
    const records = await fixture.db.execute(
      'SELECT * FROM health_observations ORDER BY id',
    );
    jest
      .mocked(openGeneratedReportReader)
      .mockResolvedValue(
        createGeneratedReportReader(
          fixture.db,
          undefined,
          db => db === fixture.db,
        ),
      );
    const nav = await renderRecordsRouteTest();
    await fireEvent.press(screen.getByTestId('records-open-generated-reports'));
    await fireEvent.press(
      await screen.findByTestId('generated-report-summary:standalone'),
    );
    await waitFor(() => expect(screen.getByText(narrative)).toBeVisible());
    await fireEvent.press(await screen.findByTestId(action));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]?.[2]?.[1]?.style).toBe('destructive');
    await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
    await waitFor(() =>
      expect(nav.getSnapshot().currentRoute.name).toBe('generated-reports'),
    );
    expect(
      (
        await fixture.db.execute(
          "SELECT id FROM symptom_summary_runs WHERE id='standalone'",
        )
      ).rows,
    ).toEqual([]);
    expect(
      await fixture.db.execute('SELECT * FROM health_observations ORDER BY id'),
    ).toEqual(records);
  } finally {
    await cleanup();
    restore();
    fixture.close();
    jest.restoreAllMocks();
  }
});
