import '../../../test-support/mocks/safeArea';
import { formatDateTime } from '../../i18n';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { DailySummaryEligibilityContext } from './DailySummaryEligibilityContext';
import { OverviewHealthConnectionAction } from './OverviewHealthConnectionAction';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';

import { savedDailyOverviewReport } from './testSupport/savedDailyOverviewReport';

const button = 'overview-artifact-daily-report-create';

test('verified absence holds the Daily Summary slot and offers health settings, unlike a read error', async () => {
  const connect = jest.fn();
  const create = jest.fn();
  const dashboard = (status: 'empty' | 'error', headingAction?: () => void) => (
    <DailySummaryEligibilityContext.Provider
      value={{
        hasEligibleHealthRecords: false,
        onOpenHealthData: connect,
      }}
    >
      <OverviewHealthConnectionAction.Provider value={headingAction}>
        <OverviewRetainedDailyWidget
          read={{ status }}
          busy={false}
          disabled={false}
          onCreate={create}
          dailyReportSources={undefined}
          canAct={() => true}
          invalidate={jest.fn()}
        />
      </OverviewHealthConnectionAction.Provider>
    </DailySummaryEligibilityContext.Provider>
  );
  const view = await render(dashboard('empty'));
  const card = screen.getByTestId('overview-artifact-daily-report');
  const envelope = StyleSheet.flatten(card.props.style);
  expect(envelope.minHeight).toBe(184);
  expect(envelope.height).toBeUndefined();
  expect(envelope.maxHeight).toBeUndefined();
  expect(screen.getByTestId(button)).toBeDisabled();
  const disabledLabel = within(screen.getByTestId(button)).getByText(
    '분석하기',
  );
  expect(StyleSheet.flatten(disabledLabel.parent?.props.style)).toMatchObject({
    backgroundColor: appColors.border,
    borderColor: appColors.secondary,
  });
  expect(
    screen.getByText('분석하려면 앱에 저장된 건강 기록이 필요해요.'),
  ).toBeVisible();
  await fireEvent.press(screen.getByTestId(button));
  await fireEvent.press(
    screen.getByTestId('overview-artifact-daily-report-connect'),
  );
  expect(create).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledTimes(1);
  await view.rerender(dashboard('empty', connect));
  expect(
    screen.queryByTestId('overview-artifact-daily-report-connect'),
  ).toBeNull();
  expect(screen.getByTestId(button)).toBeDisabled();
  expect(
    screen.getByText('분석하려면 앱에 저장된 건강 기록이 필요해요.'),
  ).toBeVisible();
  await view.rerender(dashboard('empty', jest.fn()));
  expect(
    screen.getByTestId('overview-artifact-daily-report-connect'),
  ).toBeVisible();
  await view.rerender(dashboard('error'));
  expect(screen.getByTestId('overview-artifact-daily-report')).toBe(card);
  expect(
    screen.queryByText('분석하려면 앱에 저장된 건강 기록이 필요해요.'),
  ).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.getByTestId(button)).toBeEnabled();
  const enabledLabel = within(screen.getByTestId(button)).getByText('분석하기');
  expect(StyleSheet.flatten(enabledLabel.parent?.props.style)).toMatchObject({
    backgroundColor: appColors.surface,
  });
});

test('Daily shows only the inline takeaway and opens the saved A2UI details', async () => {
  const populated = {
    status: 'saved',
    value: savedDailyOverviewReport,
  } as const;
  const widget = (
    read: typeof populated | { status: 'empty' },
    busy = false,
  ) => (
    <OverviewRetainedDailyWidget
      read={read}
      busy={busy}
      disabled={false}
      onCreate={jest.fn()}
      dailyReportSources={undefined}
      canAct={() => true}
      invalidate={jest.fn()}
    />
  );
  const view = await render(widget({ status: 'empty' }));
  const card = screen.getByTestId('overview-artifact-daily-report');
  const envelope = StyleSheet.flatten(card.props.style);
  try {
    await view.rerender(widget({ status: 'empty' }, true));
    expect(screen.getByTestId('overview-artifact-daily-report')).toBe(card);
    expect(StyleSheet.flatten(card.props.style).minHeight).toBe(
      envelope.minHeight,
    );
    expect(screen.getByTestId(button)).toBeBusy();
    await view.rerender(widget(populated));
    expect(screen.getByTestId('overview-artifact-daily-report')).toBe(card);
    expect(StyleSheet.flatten(card.props.style).minHeight).toBe(
      envelope.minHeight,
    );
    const header = within(
      screen.getByTestId('overview-artifact-daily-report-header-row'),
    );
    const titleLane = header.getByTestId(
      'overview-artifact-daily-report-heading',
    );
    const title = within(titleLane).getByText('일일 요약');
    const date = formatDateTime(new Date(populated.value.report.generatedAt));
    const badge = within(titleLane).getByText(date);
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
    expect(within(detail).getByText(`${date} 비서의 분석`)).toBeVisible();
    const overlay = screen.getByTestId('modal-direct-bottom-dock');
    expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
    const close = within(overlay).getByRole('button', { name: '‹ 한눈에' });
    expect(close).toBeVisible();
    expect(close).toHaveStyle({ width: 44, height: 44 });
    expect(overlay).toHaveProp('pointerEvents', 'box-none');
    expect(
      within(detail).queryByRole('button', { name: '‹ 한눈에' }),
    ).toBeNull();
    expect(
      within(detail).getByRole('button', { name: '다시 분석하기' }),
    ).toBeVisible();
    expect(within(detail).queryByText('근거 기록 2건')).toBeNull();
    expect(within(detail).queryByTestId('report-evidence-labels')).toBeNull();
    await fireEvent.press(close);
    expect(screen.queryByTestId('overview-daily-report-detail')).toBeNull();
  } finally {
    await view.unmount();
  }
});

test('completed generation failure explains the failure without offering a saved-head retry', async () => {
  const retry = jest.fn();
  const widget = (read: OverviewDailyReportState, onRetry?: () => void) => (
    <OverviewRetainedDailyWidget
      read={read}
      busy={false}
      disabled={false}
      onCreate={jest.fn()}
      dailyReportSources={undefined}
      canAct={() => true}
      invalidate={jest.fn()}
      onRetry={onRetry}
    />
  );
  const view = await render(widget({ status: 'error' }, retry));
  const card = screen.getByTestId('overview-artifact-daily-report');
  const readAlert = screen.getByRole('alert');
  expect(readAlert).toHaveTextContent(
    '저장한 일일 보고서를 불러오지 못했어요.',
  );
  const retryButton = screen.getByTestId(
    'overview-artifact-daily-report-retry',
  );
  expect(
    StyleSheet.flatten(readAlert.parent?.parent?.props.style),
  ).toMatchObject({
    flexDirection: 'row',
    flexWrap: 'wrap',
  });
  expect(retryButton.parent).toBe(readAlert.parent?.parent);
  await fireEvent.press(retryButton);
  expect(retry).toHaveBeenCalledTimes(1);
  await view.rerender(widget({ status: 'error', failure: 'generation' }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    '일일 요약을 완료하지 못했어요.',
  );
  expect(screen.getByTestId('overview-artifact-daily-report')).toBe(card);
  expect(screen.getByTestId(button)).toBeEnabled();
  expect(
    screen.queryByTestId('overview-artifact-daily-report-retry'),
  ).toBeNull();
});
