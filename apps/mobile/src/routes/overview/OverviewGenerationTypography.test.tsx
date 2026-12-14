import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appFontWeights, appTypography } from '../../layout/appTypography';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { appointment } from '../../nextVisitQuestions/testSupport/fixtures';
import { OverviewNextVisitCard } from '../OverviewNextVisitCard';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportDetail } from './OverviewReportNavigation';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import { OverviewVisitQuestionsSection } from './OverviewVisitQuestionsSection';

test.each([350, 824])(
  'first generation uses the same status text style across analysis surfaces at %ipt',
  async width => {
    const frame = { x: 0, y: 0, width, height: 800 };
    const create = jest.fn();
    // Only the dedicated reports retain an emphasized empty panel while busy.
    await render(
      <NavigationContentFrameContext.Provider
        value={{
          windowFrame: frame,
          viewportFrame: frame,
          reservedRegions: [],
          side: 'bottom',
          navigationFrame: null,
          availableContentFrame: frame,
        }}
      >
        <OverviewRetainedDailyWidget
          read={{ status: 'empty' }}
          busy
          disabled={false}
          onCreate={create}
          dailyReportSources={undefined}
          canAct={() => true}
          invalidate={jest.fn()}
        />
        <OverviewNextVisitCard
          appointment={appointment}
          appointmentState="ready"
          onOpenSchedule={jest.fn()}
        >
          <OverviewVisitQuestionsSection
            status="empty"
            actionBusy
            disabled={false}
            onCreate={create}
          />
        </OverviewNextVisitCard>
        <OverviewReportDetail kind="health-summary" onBack={jest.fn()}>
          <OverviewArtifactWidget
            intent="health-summary"
            state={{ status: 'empty' }}
            onCreate={create}
            disabled
            actionBusy
            verifiedEmptyAnalysis
          />
        </OverviewReportDetail>
        <OverviewReportDetail kind="possibilities" onBack={jest.fn()}>
          <OverviewPossibilityArtifact
            artifact={{
              state: 'empty',
              canCreate: false,
              actionBusy: true,
              create,
            }}
            verifiedEmptyAnalysis
          />
        </OverviewReportDetail>
      </NavigationContentFrameContext.Provider>,
    );
    await fireEvent(screen.getByTestId('overview-next-visit-panel'), 'layout', {
      nativeEvent: { layout: { width } },
    });
    for (const copy of Object.values(overviewArtifactCopy)) {
      const line = screen.getByText(t(copy.generating));
      expect(line).toBeVisible();
      expect(line).toHaveStyle({
        fontSize: appTypography.subhead.fontSize,
        color: appColors.secondary,
      });
      const weight = StyleSheet.flatten(line.props.style).fontWeight;
      expect(weight ?? appFontWeights.regular).toBe(appFontWeights.regular);
    }
    expect(create).not.toHaveBeenCalled();
  },
);
