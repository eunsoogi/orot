import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../../storage/localDataClearEvents';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { t } from '../../../i18n';
import { withoutSavedReportChecks } from '../../../storage/testSupport/withoutSavedReportChecks';
import {
  ConversationReminderDayReport,
  ConversationSavedReportMessage,
} from '../ConversationSavedReportMessage';
import { ConversationSourcePresentationScopes } from '../ConversationSourcePresentationScopes';
import type { AiFeatureServices } from '../featureServices';

const target = {
  identity: createDailyReportIdentity('2035-01-01', 'UTC')!,
  runId: 'synthetic',
  revision: 1,
};
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
});
function services() {
  const start = jest.fn();
  const lookup = jest.fn().mockResolvedValue({
    status: 'saved',
    runId: target.runId,
    revision: 1,
    context: {
      identity: target.identity,
      generationCutoff: '2035-01-01T12:00:00Z',
    },
    report: {
      coverage: [],
      followUpQuestions: [],
      supportedContext: [{ text: 'Synthetic saved analysis' }],
      observations: [],
    },
  });
  const sources = jest
    .fn()
    .mockResolvedValue({ status: 'current', sources: [] });
  return {
    start,
    lookup,
    sources,
    value: {
      dailyReport: { start, lookup },
      dailyReportSources: sources,
    } as unknown as AiFeatureServices,
  };
}

test('restores a report as an assistant message without a generator form or inference', async () => {
  const fixture = services();
  await render(
    <ConversationSavedReportMessage
      target={target}
      services={fixture.value}
      onOpenSource={jest.fn()}
    />,
  );
  await waitFor(() =>
    expect(screen.getByText(/Synthetic saved analysis/)).toBeTruthy(),
  );
  expect(screen.getByTestId('conversation-assistant-message')).toBeTruthy();
  expect(screen.queryByTestId('daily-report-screen')).toBeNull();
  expect(screen.queryByTestId('inline-daily-report-task')).toBeNull();
  expect(fixture.start).not.toHaveBeenCalled();
});

test.each(['deleted', 'stale', 'error'])(
  'a %s report never exposes stale saved prose',
  async status => {
    const fixture = services();
    fixture.lookup.mockResolvedValue({ status });
    await render(
      <ConversationSavedReportMessage
        target={target}
        services={fixture.value}
        onOpenSource={jest.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('conversation-assistant-message')).toBeTruthy(),
    );
    expect(screen.queryByText(/Synthetic saved analysis/)).toBeNull();
    expect(fixture.sources).not.toHaveBeenCalled();
    expect(fixture.start).not.toHaveBeenCalled();
  },
);

test.each([notifyLocalDataCleared, notifyLocalSourceDeleted])(
  'committed deletion clears an already visible body before reread finishes',
  async notify => {
    const fixture = services();
    await render(
      <ConversationSavedReportMessage
        target={target}
        services={fixture.value}
        onOpenSource={jest.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/Synthetic saved analysis/)).toBeTruthy(),
    );
    let finish!: (value: unknown) => void;
    fixture.lookup.mockReturnValue(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
    await act(() => notify());
    expect(screen.queryByText(/Synthetic saved analysis/)).toBeNull();
    await act(() => finish({ status: 'deleted' }));
    expect(screen.queryByText(/Synthetic saved analysis/)).toBeNull();
    expect(fixture.start).not.toHaveBeenCalled();
  },
);

/** Reopening a saved report in a conversation reads the saved run only: no
 * strict lookup and no source resolution before the body shows, even when
 * every source lookup fails. Sources resolve only from the source panel. */
test('a restored report shows its saved body with no source check', async () => {
  const fixture = services();
  fixture.sources.mockRejectedValue(new Error('source lookup failed'));
  await withoutSavedReportChecks(async () => {
    await render(
      <ConversationSavedReportMessage
        target={target}
        services={fixture.value}
        onOpenSource={jest.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/Synthetic saved analysis/)).toBeTruthy(),
    );
  });
  expect(fixture.lookup).toHaveBeenCalledWith(
    target.identity,
    expect.any(AbortSignal),
    'overview-presentation',
  );
  expect(fixture.lookup.mock.calls.every(call => call[2])).toBe(true);
  expect(fixture.sources).not.toHaveBeenCalled();
});

test('a restored report read from a replaced store owner reads the new owner', async () => {
  const fixture = services();
  const saved = await fixture.lookup();
  fixture.lookup
    .mockResolvedValueOnce({ ...saved, presentationOwner: () => false })
    .mockResolvedValueOnce({ ...saved, presentationOwner: () => true });
  await render(
    <ConversationSavedReportMessage
      target={target}
      services={fixture.value}
      onOpenSource={jest.fn()}
    />,
  );
  await waitFor(() =>
    expect(screen.getByText(/Synthetic saved analysis/)).toBeTruthy(),
  );
  expect(fixture.lookup).toHaveBeenCalledTimes(3);
});

test('a card of one exact report does not show a later summary of its day', async () => {
  const fixture = services();
  const saved = await fixture.lookup();
  fixture.lookup.mockResolvedValue({ ...saved, runId: 'later', revision: 2 });
  await render(
    <ConversationSavedReportMessage
      target={target}
      services={fixture.value}
      onOpenSource={jest.fn()}
    />,
  );
  expect(await screen.findByText(t('dailyReport.sourceError'))).toBeTruthy();
  expect(screen.queryByText(/Synthetic saved analysis/)).toBeNull();
});

test('the sources of a reminder card belong to the summary that it shows', async () => {
  const fixture = services();
  const saved = await fixture.lookup();
  fixture.lookup.mockResolvedValue({ ...saved, runId: 'later', revision: 2 });
  await render(
    <ConversationSourcePresentationScopes
      owner={Object.assign(() => true, {
        route: { isCurrent: () => true, subscribe: () => () => {} },
      })}
      services={fixture.value}
      onOpenSource={jest.fn()}
    >
      <ConversationReminderDayReport
        identity={target.identity}
        services={fixture.value}
        onOpenSource={jest.fn()}
      />
    </ConversationSourcePresentationScopes>,
  );
  await screen.findByText(/Synthetic saved analysis/);
  await fireEvent.press(
    screen.getByTestId('rag-conversation-message-0-report-sources'),
  );
  await waitFor(() => expect(fixture.sources).toHaveBeenCalled());
  expect(JSON.stringify(fixture.sources.mock.calls[0])).toContain('later');
});
