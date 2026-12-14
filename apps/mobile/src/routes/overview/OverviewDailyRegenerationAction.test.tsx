import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { OverviewReportDetail } from './OverviewReportNavigation';
import {
  OverviewDailyReportContent,
  OverviewDailyReportDetail,
} from './OverviewDailyReportDetail';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const window = Dimensions.get('window');
afterEach(() => Dimensions.set({ window }));

const report = {
  title: '합성 일일 요약',
  sections: [{ title: '오늘의 핵심', content: '합성 활동이 기록되어 있어요.' }],
};

test.each([
  ['legacy', 320],
  ['legacy', 1024],
  ['shared', 320],
  ['shared', 1024],
] as const)(
  '%s Daily detail gives permitted regeneration the common pill at width %i',
  async (surface, width) => {
    Dimensions.set({ window: { ...window, width } });
    const regenerate = jest.fn();
    const close = jest.fn();
    const dismissed = jest.fn();
    const label = t('dailyReport.overview.regenerate');
    const draw = (onRegenerate?: () => void) =>
      surface === 'legacy' ? (
        <OverviewDailyReportDetail
          report={report}
          onClose={close}
          onDismiss={dismissed}
          onRegenerate={onRegenerate}
        />
      ) : (
        <OverviewReportDetail kind="daily-summary">
          <OverviewDailyReportContent
            report={report}
            onRegenerate={onRegenerate}
          />
        </OverviewReportDetail>
      );
    const view = await render(draw(regenerate));
    const action = screen.getByRole('button', { name: label });
    expect(action).toHaveStyle({ minHeight: 44, maxWidth: '100%' });
    expect(screen.getByText(label).parent).toHaveStyle({
      minWidth: 132,
      borderRadius: appRadii.full,
      backgroundColor: appColors.surface,
    });
    expect(action).toBeEnabled();
    expect(action).not.toBeBusy();
    await fireEvent.press(action);
    expect(regenerate).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(dismissed).not.toHaveBeenCalled();

    // The owning route still suppresses rather than enables an unavailable
    // regeneration action. The existing report remains readable.
    await view.rerender(draw());
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    expect(screen.getByText(report.sections[0]!.content)).toBeVisible();
    expect(regenerate).toHaveBeenCalledTimes(1);
  },
);
