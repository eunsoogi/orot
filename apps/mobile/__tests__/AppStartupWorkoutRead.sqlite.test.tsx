import '../test-support/startupSavedReportAppMocks';
import { screen } from '@testing-library/react-native';
import { t } from '../src/i18n';
import { drawn, startupArchive, step } from '../test-support/startupArchiveApp';

jest.setTimeout(60_000);
const row = 'overview-workout-heart-rate-result';

test('only the workout row differs while its read is open and after its answer', async () => {
  const starts: string[][] = [];
  for (const answerMs of [0, 2_000]) {
    const app = await startupArchive();
    jest.useFakeTimers();
    try {
      const { view, pass } = await app.start(answerMs);
      const frames = [drawn('overview-metric-workoutHeartRate')];
      for (const ms of [400, 2_500]) {
        await pass(ms);
        frames.push(drawn('overview-metric-workoutHeartRate'));
      }
      expect(screen.getByTestId(row)).toHaveTextContent('120 BPM');
      starts.push(frames);
      await view.unmount();
    } finally {
      await app.finish();
    }
  }
  // At each moment the rest equals the start whose read answered at once.
  expect(starts[1]).toEqual(starts[0]);
  // The answer itself, between the last two moments, moved nothing either.
  expect(starts[1]![2]).toBe(starts[1]![1]);
});

test('the splash ends with the stored values, however late the workout read answers', async () => {
  const splash: number[] = [];
  for (const answerMs of [0, 2_000, undefined]) {
    const app = await startupArchive();
    jest.useFakeTimers();
    try {
      const { view, pass, splashMs } = await app.start(answerMs);
      splash.push(splashMs);
      if (answerMs === 2_000) {
        // Nothing is stored yet: only this row names its loading, later.
        expect(screen.queryByText('120 BPM')).toBeNull();
        await pass(400);
        expect(
          screen.getAllByLabelText(t('healthRecords.loading')),
        ).toHaveLength(1);
        await pass(2_500);
      }
      if (answerMs !== undefined)
        expect(screen.getByTestId(row)).toHaveTextContent('120 BPM');
      await view.unmount();
    } finally {
      await app.finish();
    }
  }
  expect(splash).toEqual([splash[0], splash[0], splash[0]]);
  expect(splash[0]).toBeLessThan(2_000);
});

test('the next start shows the stored answer in its first frame and replaces it in one step', async () => {
  const app = await startupArchive();
  jest.useFakeTimers();
  try {
    const first = await app.start(0);
    await first.pass(1_000);
    await first.view.unmount();
    const next = await app.start(2_000, 131);
    expect(screen.getByTestId(row)).toHaveTextContent('120 BPM');
    while (screen.queryByText('120 BPM')) {
      expect(screen.queryByLabelText(t('healthRecords.loading'))).toBeNull();
      await next.pass(step);
    }
    expect(screen.getByTestId(row)).toHaveTextContent('131 BPM');
    await next.view.unmount();
  } finally {
    await app.finish();
  }
});
