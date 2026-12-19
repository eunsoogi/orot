import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, Pressable, Text } from 'react-native';
import { t } from '../../i18n';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { OverviewReportDetail } from './OverviewReportNavigation';
import {
  OverviewDailyReportContent,
  OverviewDailyReportDetail,
} from './OverviewDailyReportDetail';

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

test.each(['left', 'right'] as const)(
  'keeps the retained Daily report and its actions when the first %s contour cannot fit Close',
  async side => {
    const close = jest.fn();
    const dismissed = jest.fn();
    const regenerate = jest.fn();
    const openSource = jest.fn();
    const native = mockMeasuredModalBody();
    const reference = (
      <Pressable accessibilityRole="link" onPress={openSource}>
        <Text>Synthetic saved reference</Text>
      </Pressable>
    );
    const tree = (visible: boolean, revision = 'a') => (
      <NavigationGeometryProvider>
        <OverviewDailyReportDetail
          report={visible ? report : undefined}
          revision={revision}
          sources={reference}
          onClose={close}
          onDismiss={dismissed}
          onRegenerate={regenerate}
        />
      </NavigationGeometryProvider>
    );
    try {
      const view = await render(tree(false));
      const parent = screen.getByTestId(modalWindowSensorID, {
        includeHiddenElements: true,
      });
      await fireEvent(parent, 'geometryChange', {
        nativeEvent: tallModalPresenter(side),
      });
      await view.rerender(tree(true));
      const body = await screen.findByText(report.sections[0]!.content);
      const scroll = screen.getByTestId('overview-daily-report-detail');
      let modal = body.parent;
      while (modal && modal.type !== 'Modal') modal = modal.parent;
      if (!modal) throw Error('Expected the stock Daily modal.');
      expect(modal).toHaveProp('presentationStyle', 'overFullScreen');
      expect(modal.props.allowSwipeDismissal).not.toBe(true);
      const closeLabel = t('dailyReport.overview.closeDetails');
      const actionLabel = t('dailyReport.overview.regenerate');
      expect(screen.queryByRole('button', { name: closeLabel })).toBeNull();
      const sensor = screen
        .getAllByTestId(modalWindowSensorID, { includeHiddenElements: true })
        .find(node => node !== parent);
      if (!sensor)
        throw Error('Expected a current Daily modal geometry sensor.');

      native.hold();
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: firstShortModal(side),
      });
      expect(body).toBeVisible();
      expect(screen.getByRole('button', { name: actionLabel })).toBeEnabled();
      expect(screen.queryByRole('button', { name: closeLabel })).toBeNull();
      await act(async () => native.release());
      expect(
        screen.getByTestId('daily-report-detail-close-escape'),
      ).toHaveStyle({ bottom: 430 });
      const oldClose = screen.getByRole('button', { name: closeLabel });
      expect(oldClose).toBeEnabled();
      const activate = oldClose.props.onPress;
      expect(typeof activate).toBe('function');

      // A longer body occupies the same real reader lane. Never hold a
      // fallback action across a new saved reading or cover its actions.
      native.hold();
      native.resize(690);
      await view.rerender(tree(true, 'b'));
      await act(async () => activate());
      expect(close).not.toHaveBeenCalled();
      await act(async () => native.release());
      expect(screen.queryByRole('button', { name: closeLabel })).toBeNull();
      expect(screen.getByTestId('overview-daily-report-detail')).toBe(scroll);
      expect(screen.getByRole('link')).toBeEnabled();
      expect(screen.getByRole('button', { name: actionLabel })).toBeEnabled();

      native.resize(132);
      await fireEvent(scroll, 'contentSizeChange', 880, 132);
      expect(screen.getByRole('button', { name: closeLabel })).toBeEnabled();
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: {
          windowDetached: firstShortModal(side).windowObservationID,
        },
      });
      expect(screen.queryByRole('button', { name: closeLabel })).toBeNull();
      expect(body).toBeVisible();
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: firstShortModal(side),
      });
      expect(screen.getByRole('button', { name: closeLabel })).toBeEnabled();
      await fireEvent.press(screen.getByRole('link'));
      expect(openSource).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByRole('button', { name: closeLabel }));
      expect(close).toHaveBeenCalledTimes(1);
      expect(regenerate).not.toHaveBeenCalled();
      expect(dismissed).not.toHaveBeenCalled();
    } finally {
      native.restore();
    }
  },
);
