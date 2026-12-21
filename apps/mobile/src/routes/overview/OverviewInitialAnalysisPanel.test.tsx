import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportDetail } from './OverviewReportNavigation';

// Health Record Summary no longer has an At a Glance creation panel, so only
// Disease Possibility owns the initial analysis panel.
test.each(['possibilities'] as const)(
  '%s groups only admitted empty analysis with its one typed action',
  async kind => {
    const create = jest.fn();
    const id = 'overview-possibility-artifact';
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
      const body = (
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

    await view.rerender(draw({ busy: true }));
    expect(panel()).toHaveStyle({ backgroundColor: appColors.primarySoft });
    const progressCopy = '건강 기록을 바탕으로 질병 가능성을 분석하고 있어요.';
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
    const loadingCopy = '저장한 질병 가능성 보고서를 확인하고 있어요.';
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
