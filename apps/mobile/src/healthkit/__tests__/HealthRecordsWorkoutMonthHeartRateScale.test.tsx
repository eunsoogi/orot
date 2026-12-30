import { fireEvent, render, screen } from '@testing-library/react-native';
import { HealthRecordsWorkoutMonthHeartRate } from '../HealthRecordsWorkoutMonthHeartRate';
import { useRecordsWorkoutMonthHeartRate } from '../useRecordsWorkoutMonthHeartRate';

jest.mock('../useRecordsWorkoutMonthHeartRate');

test('the workout heart-rate chart draws its lowest and highest BPM on the scale', async () => {
  jest.mocked(useRecordsWorkoutMonthHeartRate).mockReturnValue({
    status: 'ready',
    value: {
      status: 'available',
      mean: 120,
      days: [
        {
          date: '2026-10-01',
          statistics: { sampleCount: 5, minimum: 90, mean: 120, maximum: 150 },
        },
        { date: '2026-10-02', statistics: null },
      ],
    },
  } as unknown as ReturnType<typeof useRecordsWorkoutMonthHeartRate>);
  await render(
    <HealthRecordsWorkoutMonthHeartRate
      window={{} as never}
      timeZone="Asia/Seoul"
    />,
  );
  await fireEvent(
    screen.getByTestId('health-records-workout-month-heart-rate'),
    'layout',
    { nativeEvent: { layout: { width: 300 } } },
  );
  const plot = screen.getByTestId('chart-range-plot', {
    includeHiddenElements: true,
  });
  // SVG text keeps the string it draws in the content of its span.
  const labels = plot
    .queryAll(element => element.type === 'RNSVGTSpan')
    .map(element => element.props.content);
  expect(labels).toEqual(expect.arrayContaining(['90 BPM', '150 BPM']));
});
