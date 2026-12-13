import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewReportDetail } from './OverviewReportNavigation';

test('Health Summary analysis keeps its surface and controls without a persistent outline', async () => {
  const create = jest.fn();
  const retry = jest.fn();
  const draw = (
    status: 'empty' | 'loading' | 'error' | 'settled',
    detail = true,
    recovery: {
      previous?: boolean;
      notice?: string;
      displayOnly?: boolean;
    } = {},
  ) => {
    const widget = (
      <OverviewArtifactWidget
        intent="health-summary"
        state={
          status === 'settled'
            ? {
                status,
                artifact: {
                  previous: recovery.previous,
                  summary: {
                    result: {
                      reference: {
                        summaryId: 'synthetic',
                        window: {
                          fromInclusive: '2026-10-01',
                          toExclusive: '2026-10-02',
                          timeZone: 'UTC',
                        },
                      },
                      analysis: {
                        hypotheses: [
                          {
                            title: '합성 항목',
                            summary: '합성 요약 본문',
                            uncertainty: '',
                            missingData: [],
                            supportingEvidence: [],
                            contraryEvidence: [],
                          },
                        ],
                      },
                    },
                    onOpenSource: jest.fn(),
                    onLinkError: jest.fn(),
                  },
                },
              }
            : { status }
        }
        onCreate={create}
        onRetry={retry}
        notice={recovery.notice}
        displayOnly={recovery.displayOnly}
      />
    );
    return detail ? (
      <OverviewReportDetail kind="health-summary">
        {widget}
      </OverviewReportDetail>
    ) : (
      widget
    );
  };
  const view = await render(draw('error'));
  const panel = () => screen.getByTestId('overview-artifact-health-summary');
  const shell = {
    backgroundColor: appColors.overviewWidgetSurface,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
    gap: appSpacing.md,
  };
  for (const status of ['error', 'loading', 'empty', 'settled'] as const) {
    await view.rerender(draw(status));
    const recovery = status === 'error' || status === 'loading';
    expect(panel()).toHaveStyle({
      ...shell,
      borderWidth: 0,
      gap: recovery ? appSpacing.xs : appSpacing.md,
      paddingHorizontal: recovery
        ? appSpacing.lg
        : status === 'settled'
          ? appSpacing.cozy
          : appSpacing.none,
      ...(status === 'settled' ? { paddingVertical: appSpacing.md } : {}),
    });
    expect(
      within(panel()).getByRole('button', { name: '분석하기' }),
    ).toBeEnabled();
  }
  expect(within(panel()).getByText('합성 요약 본문')).toBeVisible();
  expect(retry).not.toHaveBeenCalled();
  await fireEvent.press(
    within(panel()).getByRole('button', { name: '분석하기' }),
  );
  expect(create).toHaveBeenCalledWith('health-summary');
  const retryAction = () =>
    within(panel()).queryByTestId('overview-artifact-health-summary-retry');
  await view.rerender(draw('error'));
  await fireEvent.press(
    within(panel()).getByTestId('overview-artifact-health-summary-retry'),
  );
  expect(retry).toHaveBeenCalledTimes(1);
  await view.rerender(draw('error', true, { displayOnly: true }));
  expect(retryAction()).toBeNull();
  expect(
    within(panel()).queryByRole('button', { name: '분석하기' }),
  ).toBeNull();

  for (const recovery of [{ previous: true }, { notice: '합성 복구 안내' }]) {
    await view.rerender(draw('settled', true, recovery));
    expect(panel()).toHaveStyle({
      ...shell,
      borderWidth: 0,
      gap: appSpacing.xs,
      paddingHorizontal: appSpacing.lg,
    });
    expect(within(panel()).getByText('합성 요약 본문')).toBeVisible();
    expect(retryAction()).toBeNull();
    if (recovery.notice)
      expect(within(panel()).getByText(recovery.notice)).toBeVisible();
  }
  await view.rerender(draw('error', false));
  expect(panel()).toHaveStyle({
    ...shell,
    borderWidth: StyleSheet.hairlineWidth,
  });
});
