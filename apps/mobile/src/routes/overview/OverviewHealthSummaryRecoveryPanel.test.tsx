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
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportDetail } from './OverviewReportNavigation';

test('Health Summary analysis uses the Disease Possibility frame without losing recovery controls', async () => {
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
      <>
        <OverviewReportDetail kind="health-summary">
          {widget}
        </OverviewReportDetail>
        <OverviewReportDetail kind="possibilities">
          <OverviewPossibilityArtifact
            artifact={{ state: 'empty', canCreate: false, create: jest.fn() }}
          />
        </OverviewReportDetail>
      </>
    ) : (
      widget
    );
  };
  const view = await render(draw('error'));
  const panel = () => screen.getByTestId('overview-artifact-health-summary');
  const expectSharedReaderFrame = () => {
    const possibility = screen.getByTestId('overview-possibility-artifact');
    const actual = StyleSheet.flatten(panel().props.style);
    expect(actual).toEqual(StyleSheet.flatten(possibility.props.style));
    expect(actual).toMatchObject({ gap: appSpacing.md, minWidth: 0 });
    expect(actual).not.toHaveProperty('backgroundColor');
    expect(actual).not.toHaveProperty('borderWidth');
  };
  const shell = {
    backgroundColor: appColors.overviewWidgetSurface,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
    gap: appSpacing.md,
  };
  for (const status of ['error', 'loading', 'empty', 'settled'] as const) {
    await view.rerender(draw(status));
    expectSharedReaderFrame();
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
    expectSharedReaderFrame();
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
