import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { startupMigrationProgress } from '../../storage/startupMigrationProgress';
import { useContext, useEffect } from 'react';
import { Text } from 'react-native';
import { useAppRuntimeActive } from '../AppRuntimeActivation';
import { observeColdOverviewForTest } from '../coldOverviewTrace';
import {
  StartupInitialEntry,
  StartupOverviewCanonicalEntry,
  startupSplashCeilingMs,
} from '../StartupOverviewCanonicalEntry';
import {
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../StartupOverviewViewReceipts';
import type {
  StartupOverviewCommittedGroup,
  StartupOverviewFrame,
} from '../startupOverviewSettlement';
import type { StartupOverviewReportOwner } from '../../routes/overview/StartupOverviewReportPreparation';

const reportOwner = {} as StartupOverviewReportOwner;
const selected: StartupOverviewFrame['selection'] = {
  state: 'resolved',
  expects: new Set(['workoutHeart']),
};
let entry: NonNullable<React.ContextType<typeof StartupInitialEntry>>;
const activated = jest.fn();

function Scene({
  summary,
  workout,
}: {
  summary?: StartupOverviewCommittedGroup;
  workout?: StartupOverviewCommittedGroup;
}) {
  const actor = useContext(StartupInitialEntry);
  if (actor) entry = actor;
  const active = useAppRuntimeActive();
  useEffect(() => {
    if (active) activated();
  }, [active]);
  useStartupOverviewSelectionReceipt(selected);
  useStartupOverviewGroupReceipt('nextVisit', 'verified-empty');
  useStartupOverviewGroupReceipt('savedVisitQuestions', 'verified-empty');
  useStartupOverviewGroupReceipt('dailySummary', summary);
  useStartupOverviewGroupReceipt('ordinary', 'ready');
  useStartupOverviewGroupReceipt('workoutHeart', workout);
  return <Text>first overview</Text>;
}

const tree = (props: Parameters<typeof Scene>[0]) => (
  <StartupOverviewCanonicalEntry reportOwner={reportOwner}>
    <Scene {...props} />
  </StartupOverviewCanonicalEntry>
);

const splash = () => screen.queryByTestId('startup-surface');
const scene = () =>
  screen.getByTestId('startup-retained-scene', { includeHiddenElements: true });

async function admitOverview() {
  await act(() => {
    entry.classify('url', 'settled');
    entry.classify('reply', 'settled');
    entry.classify('reminders', 'settled');
  });
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.useRealTimers());

test('ordinary first Overview keeps the splash until a slow selected widget commits', async () => {
  const view = await render(tree({ summary: 'ready' }));
  // Covered while the initial inbox is still arbitrating, too.
  expect(splash()).toBeVisible();
  await admitOverview();
  expect(splash()).toBeVisible();
  expect(screen.queryByText('first overview')).toBeNull();
  expect(scene()).toHaveProp('pointerEvents', 'none');
  expect(scene()).toHaveProp('accessibilityElementsHidden', true);
  expect(activated).not.toHaveBeenCalled();
  await view.rerender(tree({ summary: 'ready', workout: 'ready' }));
  expect(splash()).toBeNull();
  expect(screen.getByText('first overview')).toBeVisible();
  expect(scene()).toHaveProp('pointerEvents', 'auto');
  expect(scene()).toHaveProp('accessibilityElementsHidden', false);
  expect(activated).toHaveBeenCalledTimes(1);
  // First display only: a later group change never brings the splash back.
  await view.rerender(tree({ workout: 'ready' }));
  expect(splash()).toBeNull();
  expect(screen.getByText('first overview')).toBeVisible();
});

test.each(['verified-empty', 'unavailable'] as const)(
  'a confirmed %s widget releases the splash',
  async state => {
    const view = await render(tree({ summary: 'ready' }));
    await admitOverview();
    expect(splash()).toBeVisible();
    await view.rerender(tree({ summary: state, workout: state }));
    expect(splash()).toBeNull();
    expect(screen.getByText('first overview')).toBeVisible();
    expect(activated).toHaveBeenCalledTimes(1);
  },
);

test('the splash shows startup migration progress while it holds', async () => {
  const owner = startupMigrationProgress.begin();
  try {
    await render(tree({}));
    await act(async () => owner.report(true));
    expect(
      screen.getByRole('progressbar', {
        name: t('app.startup.migratingDatabase'),
      }),
    ).toBeVisible();
  } finally {
    owner.retire();
  }
});

test('an initial deep link takes precedence over the pending Overview', async () => {
  await render(tree({}));
  expect(splash()).toBeVisible();
  await act(() => entry.explicit());
  expect(splash()).toBeNull();
  expect(screen.getByText('first overview')).toBeVisible();
  expect(activated).toHaveBeenCalledTimes(1);
});

test('a startup entry failure shows recovery instead of the splash', async () => {
  await render(tree({}));
  await act(() => entry.classify('reply', 'unavailable'));
  expect(splash()).toBeNull();
  expect(screen.getByTestId('startup-recovery-surface')).toBeVisible();
  await fireEvent.press(screen.getByRole('button'));
  expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
  // Retry goes back to the ordinary first-display hold.
  expect(splash()).toBeVisible();
  await admitOverview();
  expect(splash()).toBeVisible();
});

test('a startup that never settles cannot hold the splash forever', async () => {
  jest.useFakeTimers();
  const mark = jest.fn();
  const stop = observeColdOverviewForTest(mark, () => 0);
  await render(tree({ summary: 'ready' }));
  await admitOverview();
  await act(() => jest.advanceTimersByTime(startupSplashCeilingMs - 1));
  expect(splash()).toBeVisible();
  const expired = expect.objectContaining({ outcome: 'expired' });
  expect(mark).not.toHaveBeenCalledWith(expired);
  await act(() => jest.advanceTimersByTime(1));
  expect(splash()).toBeNull();
  expect(screen.getByText('first overview')).toBeVisible();
  expect(screen.queryByTestId('startup-recovery-surface')).toBeNull();
  // Elapsed time never approves readiness for unrelated startup workers.
  expect(activated).not.toHaveBeenCalled();
  // The record says that the ceiling, not the stored values, ended the splash.
  expect(mark).toHaveBeenCalledWith(expired);
  stop();
});
