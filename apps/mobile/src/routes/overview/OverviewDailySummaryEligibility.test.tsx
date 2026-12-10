import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { DailySummaryEligibilityContext } from './DailySummaryEligibilityContext';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';

import { savedDailyOverviewReport } from './testSupport/savedDailyOverviewReport';

const button = 'overview-artifact-daily-report-create';

test('verified absence holds the Daily Summary slot and offers health settings, unlike a read error', async () => {
  const connect = jest.fn();
  const create = jest.fn();
  const dashboard = (status: 'empty' | 'error') => (
    <DailySummaryEligibilityContext.Provider
      value={{
        hasEligibleHealthRecords: false,
        onOpenHealthData: connect,
      }}
    >
      <OverviewRetainedDailyWidget
        read={{ status }}
        busy={false}
        disabled={false}
        onCreate={create}
        dailyReportSources={undefined}
        canAct={() => true}
        invalidate={jest.fn()}
      />
    </DailySummaryEligibilityContext.Provider>
  );
  const view = await render(dashboard('empty'));
  const card = screen.getByTestId('overview-artifact-daily-report');
  expect(screen.getByTestId(button)).toBeDisabled();
  expect(
    screen.getByText('분석하려면 앱에 저장된 건강 기록이 필요해요.'),
  ).toBeVisible();
  await fireEvent.press(screen.getByTestId(button));
  await fireEvent.press(
    screen.getByTestId('overview-artifact-daily-report-connect'),
  );
  expect(create).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledTimes(1);
  await view.rerender(dashboard('error'));
  expect(screen.getByTestId('overview-artifact-daily-report')).toBe(card);
  expect(
    screen.queryByText('분석하려면 앱에 저장된 건강 기록이 필요해요.'),
  ).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.getByTestId(button)).toBeEnabled();
});

test('Daily shows only the inline takeaway and opens the saved A2UI details', async () => {
  const view = await render(
    <OverviewRetainedDailyWidget
      read={{ status: 'saved', value: savedDailyOverviewReport }}
      busy={false}
      disabled={false}
      onCreate={jest.fn()}
      dailyReportSources={undefined}
      canAct={() => true}
      invalidate={jest.fn()}
    />,
  );
  try {
    const header = within(
      screen.getByTestId('overview-artifact-daily-report-header-row'),
    );
    const titleLane = header.getByTestId(
      'overview-artifact-daily-report-heading',
    );
    const title = within(titleLane).getByText('일일 요약');
    const badge = within(titleLane).getByText('11/9');
    expect(StyleSheet.flatten(titleLane.props.style)).toMatchObject({
      flexGrow: 1,
      flexShrink: 1,
    });
    expect(badge.parent).toBe(title.parent);
    expect(StyleSheet.flatten(badge.parent?.props.style)).toMatchObject({
      flexDirection: 'row',
      flexWrap: 'wrap',
    });
    expect(header.getByRole('button', { name: '자세히 보기' })).toBeVisible();
    expect(screen.queryByText('합성 내일 할 일')).toBeNull();
    expect(screen.queryByText('다시 분석하기')).toBeNull();
    expect(screen.queryByText('근거 기록 2건')).toBeNull();
    await fireEvent.press(
      screen.getByTestId('overview-artifact-daily-report-details'),
    );
    const detail = await screen.findByTestId('overview-daily-report-detail');
    expect(within(detail).getByText('합성 내일 할 일')).toBeVisible();
    expect(
      within(detail).getByText('2026년 11월 9일 · 비서의 분석'),
    ).toBeVisible();
    expect(
      within(detail).getByRole('button', { name: '‹ 한눈에' }),
    ).toBeVisible();
    expect(
      within(detail).getByRole('button', { name: '다시 분석하기' }),
    ).toBeVisible();
    expect(within(detail).getByText('근거 기록 2건')).toBeVisible();
  } finally {
    await view.unmount();
  }
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
