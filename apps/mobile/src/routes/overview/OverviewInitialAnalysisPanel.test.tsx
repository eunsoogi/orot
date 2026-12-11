import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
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
    const starting = within(panel()).getByRole('button', { name: '분석 중' });
    expect(starting).toBeDisabled();
    await fireEvent.press(starting);
    expect(create).toHaveBeenCalledTimes(1);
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
    }
  },
);
