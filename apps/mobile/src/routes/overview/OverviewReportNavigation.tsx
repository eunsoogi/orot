import { useInitialOverviewAllHistoryAbsence } from './useInitialOverviewAllHistoryAbsence';
import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import type { StartupOverviewCommittedGroup } from '../../appEntry/startupOverviewSettlement';
import { createContext, useContext, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../../assistantAppearance/appearance';
import { AppText } from '../../layout/AppText';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import { appFontSizes } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { SavedReportDetail } from '../../layout/SavedReportDetail';
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import type { savedHealthSummaryLauncher } from '../../ragConversation/healthSummary';
import { t } from '../../i18n';
import { generatedMaterialDate } from '../../generatedReports/generatedMaterialDate';

export type OverviewReportKind = 'possibilities' | 'health-summary';
export const OverviewReportDetailContext = createContext(false);

/** The dedicated analysis panel must never assert empty before its live owner. */
export function useOverviewInitialAnalysisPanel(canPresent: boolean) {
  return useContext(OverviewReportDetailContext) && canPresent;
}

/** Must come from an exact guarded all-history read, never a Daily preview. */
export const OverviewAllHistoryEligibility = createContext<
  'has-records' | 'verified-empty' | undefined
>(undefined);

export function useOverviewReportNavigation(
  actionsCurrent: () => boolean,
  onVisibility?: (visible: boolean) => void,
  pushAnalysis?: (kind: OverviewReportKind) => void,
) {
  const [report, setReport] = useState<OverviewReportKind>();
  const scrollPosition = useNavigationRouteScrollPosition();
  useLayoutEffect(() => {
    if (report) scrollPosition?.scrollToTop();
  }, [report, scrollPosition]);
  return {
    report,
    open(kind: OverviewReportKind) {
      if (!actionsCurrent()) return;
      if (pushAnalysis) {
        Keyboard.dismiss();
        pushAnalysis(kind);
        return;
      }
      scrollPosition?.preserve();
      Keyboard.dismiss();
      setReport(kind);
      onVisibility?.(true);
    },
    close() {
      setReport(undefined);
      onVisibility?.(false);
      scrollPosition?.restore();
    },
  };
}

const reportKinds = {
  possibilities: 'possibilities',
  'health-summary': 'health_summary',
  'daily-summary': 'daily_report',
} as const;

const titleKeys = {
  possibilities: 'overview.artifact.possibilityTitle',
  'health-summary': 'ragConversation.conversation.healthSummary.title',
} as const;

export function OverviewReportLauncher({
  kind,
  patternFinder = false,
  savedDate,
  summarySaved,
  receipt,
  startupPreview,
  onOpen,
}: {
  readonly kind: OverviewReportKind;
  readonly patternFinder?: boolean;
  readonly savedDate?: string;
  readonly summarySaved?: ReturnType<typeof savedHealthSummaryLauncher>;
  readonly receipt?: StartupOverviewCommittedGroup;
  readonly startupPreview?: boolean;
  readonly onOpen: () => void;
}) {
  useStartupOverviewGroupReceipt(
    kind === 'possibilities' ? 'possibility' : 'healthSummary',
    receipt,
  );
  // Only the live Pattern Finder replaces the launcher; saved Health Summaries retain their own dates and titles.
  const pattern = kind === 'health-summary' && patternFinder;
  const title = t(pattern ? 'healthPatterns.title' : titleKeys[kind]);
  const storedAt = pattern ? undefined : (summarySaved?.createdAt ?? savedDate);
  const date = generatedMaterialDate(storedAt);
  const sourceEligibility = useContext(OverviewAllHistoryEligibility);
  // An unknown/failed archive is not empty, and saved reports stay open.
  const needsRecords =
    !pattern &&
    !date &&
    receipt === 'verified-empty' &&
    sourceEligibility === 'verified-empty';
  const period =
    !pattern && summarySaved?.recentSevenDays
      ? t('overview.analysis.sevenDays')
      : undefined;
  const saved = date
    ? t('overview.analysis.savedReportDate', { date })
    : undefined;
  const supporting =
    [period, saved].filter(Boolean).join(' ') ||
    t(
      needsRecords
        ? 'overview.analysis.needsRecords'
        : 'overview.analysis.open',
    );
  return (
    <Pressable
      testID={`overview-open-analysis-${kind}`}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={supporting}
      accessibilityState={{ disabled: needsRecords }}
      disabled={needsRecords}
      onPress={needsRecords ? undefined : onOpen}
      style={({ pressed }) => [styles.launcher, pressed && styles.pressed]}
    >
      <View
        style={styles.launcherIdentity}
        testID={`overview-analysis-launcher-${kind}-${startupPreview ? 'startup' : 'live'}`}
      >
        <AppText style={styles.launcherTitle}>{title}</AppText>
        <AppText style={styles.supporting}>{supporting}</AppText>
      </View>
      {needsRecords ? null : (
        <AppSymbol name="chevron.right" size={12} color={appColors.secondary} />
      )}
    </Pressable>
  );
}

export function OverviewReportDetail({
  kind,
  onBack,
  subtitle,
  interactive,
  registeredRouteHeading,
  children,
}: {
  readonly kind: OverviewReportKind | 'daily-summary';
  readonly onBack?: () => void;
  readonly subtitle?: string;
  readonly interactive?: boolean;
  readonly registeredRouteHeading?: boolean;
  readonly children: ReactNode;
}) {
  const appearance = useAssistantAppearance();
  const name = appearance?.value.name || defaultAssistantName;
  return (
    <SavedReportDetail
      testID={`overview-analysis-${kind}`}
      kind={reportKinds[kind]}
      focusKey={kind}
      interactive={interactive}
      registeredRouteHeading={registeredRouteHeading}
      leading={
        onBack ? (
          <Pressable
            testID="overview-analysis-back"
            accessibilityRole="button"
            accessibilityLabel={t('overview.analysis.back')}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
            onPress={onBack}
          >
            <AppText style={styles.backLabel}>
              {t('overview.analysis.backText')}
            </AppText>
          </Pressable>
        ) : null
      }
      metadata={
        <AppText style={styles.supporting}>
          {subtitle ?? t('overview.assistantAnalysis', { name })}
        </AppText>
      }
    >
      <OverviewReportDetailContext.Provider value={true}>
        {children}
      </OverviewReportDetailContext.Provider>
    </SavedReportDetail>
  );
}

/** Hide visual chrome without unmounting the dashboard and losing its scroll/data. */
export function OverviewRetainedDashboard({
  hidden,
  checkSources,
  children,
}: {
  readonly hidden: boolean;
  readonly checkSources: boolean;
  readonly children: ReactNode;
}) {
  const eligibility = useInitialOverviewAllHistoryAbsence(checkSources);
  return (
    <OverviewAllHistoryEligibility.Provider value={eligibility}>
      <View style={[styles.dashboard, hidden && styles.hidden]}>
        {children}
      </View>
    </OverviewAllHistoryEligibility.Provider>
  );
}

const styles = StyleSheet.create({
  dashboard: { flex: 1 },
  hidden: { display: 'none' },
  launcher: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    gap: appSpacing.sm,
    // Use the analysis card's horizontal inset and keep the two-line row compact.
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    borderRadius: appRadii.control,
    backgroundColor: appColors.overviewWidgetSurface,
  },
  launcherIdentity: { flex: 1, gap: appSpacing.micro, minWidth: 0 },
  launcherTitle: { fontSize: appFontSizes.body, fontWeight: '600' },
  supporting: { fontSize: appFontSizes.footnote, color: appColors.secondary },
  back: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  backLabel: { fontSize: appFontSizes.callout, color: appColors.primaryText },
  pressed: { opacity: 0.68 },
});
