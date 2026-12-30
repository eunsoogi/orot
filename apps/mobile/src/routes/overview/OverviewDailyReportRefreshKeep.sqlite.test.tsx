import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';
import { frameProbe, refreshHold } from './testSupport/overviewRefreshHold';

function Mounted(props: OverviewDailyReportOwner) {
  const view = useOverviewDailyReportArtifact(props);
  useLayoutEffect(() => frames.check());
  return view ?? null;
}

const body = 'overview-artifact-daily-report-body';
const create = 'overview-artifact-daily-report-create';
const details = 'overview-artifact-daily-report-details';
async function regenerate() {
  await fireEvent.press(screen.getByTestId(details));
  await fireEvent.press(
    await screen.findByTestId('overview-daily-report-regenerate'),
  );
}
const loading = t('overview.widget.daily.loading');
const hidden = { includeHiddenElements: true };
const frames = frameProbe({
  mounted: () => !!screen.queryByTestId(body, hidden),
  'no loading caption': () => !screen.queryByText(loading, hidden),
});

/** #3172: a shown report stays through the re-read after a generation; only
 * a clear or the read's own result removes it, and only generation spins. */
test('Daily keeps the shown report while it reads again', async () => {
  const fixture = await dailyArtifactFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
  const feature = fixture.services.dailyReport!;
  const lookup = feature.lookup.bind(feature);
  const read = refreshHold();
  const generation = refreshHold();
  let withdrawn = false;
  let readFailed = false;
  let answering = false;
  // Only the card's own reads are held; generation reads pass through.
  jest
    .spyOn(feature, 'lookup')
    .mockImplementation(async (reportIdentity, signal, mode) => {
      if (mode !== 'overview-presentation' || answering)
        return lookup(reportIdentity, signal, mode);
      await read.wait();
      if (readFailed) return { status: 'error' };
      const result = await lookup(reportIdentity, signal, mode);
      return withdrawn ? { ...result, status: 'missing' } : result;
    });
  const send = fixture.services.sendRagMessage;
  const sendImpl = send.getMockImplementation()!;
  send.mockImplementation(async (...args) => {
    await generation.wait();
    answering = true;
    try {
      return await sendImpl(...args);
    } finally {
      answering = false;
    }
  });
  const view = await render(
    <Mounted
      active
      store={fixture.store}
      services={fixture.services}
      onOpenSource={jest.fn()}
    />,
  );
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());

    // Generation alone spins and locks the button against a second run.
    generation.hold();
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId(create).props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId(create));
    await act(async () => generation.release());
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(send).toHaveBeenCalledTimes(1);

    // The re-read after a new generation keeps the same mounted report in
    // every frame, without a spinner or a lock, until its result settles.
    const shown = screen.getByTestId(body);
    read.hold();
    await regenerate();
    frames.start();
    await act(async () => {
      await send.mock.results.at(-1)!.value;
    });
    await waitFor(() => expect(screen.getByTestId(details)).toBeEnabled());
    expect(screen.getByTestId(body)).toBe(shown);
    expect(screen.queryAllByTestId(/-progress$/u, hidden)).toHaveLength(0);
    expect(screen.queryByTestId(create)).toBeNull();
    // A transient failure also keeps the already authenticated revision.
    readFailed = true;
    await act(async () => read.release());
    await waitFor(() => expect(screen.getByTestId(body)).toBe(shown));
    expect(frames.stop()).toEqual([]);

    readFailed = false;
    // A local data clear removes it at once, before any read settles.
    read.hold();
    await act(async () => notifyLocalDataCleared());
    expect(screen.queryByTestId(body)).toBeNull();
    await act(async () => read.release());
    expect(await screen.findByTestId(body)).toBeVisible();

    // A re-read whose result withdrew the report removes it when it settles.
    read.hold();
    await regenerate();
    await act(async () => {
      await send.mock.results.at(-1)!.value;
    });
    expect(screen.getByTestId(body)).toBeVisible();
    withdrawn = true;
    await act(async () => read.release());
    await waitFor(() => expect(screen.queryByTestId(body)).toBeNull());
  } finally {
    await act(async () => read.release());
    await act(async () => generation.release());
    await view.unmount();
    clock.mockRestore();
    AppState.currentState = previous;
    fixture.close();
  }
});
