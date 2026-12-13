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

const analysisKinds = ['health-summary', 'possibilities'] as const;

test.each(analysisKinds)(
  '%s groups only admitted empty analysis with its one typed action',
  async kind => {
    const create = jest.fn();
    const id =
      kind === 'health-summary'
        ? 'overview-artifact-health-summary'
        : 'overview-possibility-artifact';
    const draw = ({
      status = 'empty',
      admitted = true,
      busy = false,
      blocked = false,
      detail = true,
      displayOnly = false,
    }: {
      status?: 'empty' | 'error' | 'loading';
      admitted?: boolean;
      busy?: boolean;
      blocked?: boolean;
      detail?: boolean;
      displayOnly?: boolean;
    } = {}) => {
      const body =
        kind === 'health-summary' ? (
          <OverviewArtifactWidget
            intent="health-summary"
            state={{ status }}
            onCreate={create}
            disabled={blocked || busy}
            actionBusy={busy}
            displayOnly={displayOnly}
            verifiedEmptyAnalysis={admitted}
          />
        ) : (
          <OverviewPossibilityArtifact
            artifact={{
              state: status,
              canCreate: !blocked && !busy,
              actionBusy: busy,
              create,
            }}
            displayOnly={displayOnly}
            verifiedEmptyAnalysis={admitted}
          />
        );
      return detail ? (
        <OverviewReportDetail kind={kind} onBack={jest.fn()}>
          {body}
        </OverviewReportDetail>
      ) : (
        body
      );
    };
    const view = await render(draw());
    const panel = () => screen.getByTestId(id);
    const label = '아직 만든 분석이 없어요.';
    const action = () =>
      within(panel()).getByRole('button', { name: '분석하기' });
    expect(panel()).toHaveStyle({
      alignSelf: 'stretch',
      backgroundColor: appColors.primarySoft,
      padding: appSpacing.lg,
      borderRadius: appRadii.card,
    });
    expect(within(panel()).getByText(label)).toHaveStyle({
      color: appColors.text,
      fontWeight: '600',
    });
    await fireEvent.press(action());
    expect(create).toHaveBeenCalledTimes(1);
    if (kind === 'health-summary') expect(create).toHaveBeenCalledWith(kind);

    await view.rerender(draw({ busy: true }));
    expect(panel()).toHaveStyle({ backgroundColor: appColors.primarySoft });
    const progressCopy =
      kind === 'health-summary'
        ? '건강 기록을 요약하고 있어요.'
        : '건강 기록을 바탕으로 질병 가능성을 분석하고 있어요.';
    expect(within(panel()).getByText(progressCopy)).toBeVisible();
    expect(within(panel()).queryByText(label)).toBeNull();
    const starting = within(panel()).getByRole('button', { name: '분석 중' });
    expect(starting).toBeDisabled();
    await fireEvent.press(starting);
    expect(create).toHaveBeenCalledTimes(1);
    expect(
      within(panel()).getAllByTestId(/-progress$/, {
        includeHiddenElements: true,
      }),
    ).toHaveLength(1);
    await view.rerender(draw({ busy: true, status: 'loading' }));
    expect(within(panel()).queryByText(progressCopy)).toBeNull();
    const loadingCopy =
      kind === 'health-summary'
        ? '저장한 건강 기록 요약을 확인하고 있어요.'
        : '저장한 질병 가능성 보고서를 확인하고 있어요.';
    expect(await within(panel()).findByText(loadingCopy)).toBeVisible();
    expect(
      within(panel()).getAllByTestId(/-progress$/, {
        includeHiddenElements: true,
      }),
    ).toHaveLength(1);

    for (const props of [
      { admitted: false },
      { blocked: true },
      { status: 'error' as const },
      { status: 'loading' as const },
      { detail: false },
      { displayOnly: true },
    ]) {
      await view.rerender(draw(props));
      expect(panel()).not.toHaveStyle({
        backgroundColor: appColors.primarySoft,
      });
      if (props.admitted === false)
        expect(
          await within(panel()).findByText(
            '저장한 분석이 있는지 아직 확인하지 못했어요.',
          ),
        ).toBeVisible();
    }
    expect(create).toHaveBeenCalledTimes(1);
  },
);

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
