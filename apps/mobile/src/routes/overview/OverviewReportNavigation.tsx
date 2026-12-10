import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import type { StartupOverviewCommittedGroup } from '../../appEntry/startupOverviewSettlement';
import { createContext, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { appSpacing } from '../../layout/appSpacing';
import { PageHeading } from '../../layout/PageHeading';
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import { t } from '../../i18n';

export type OverviewReportKind = 'possibilities' | 'health-summary';
export const OverviewReportDetailContext = createContext(false);

export function useOverviewReportNavigation(
  actionsCurrent: () => boolean,
  onVisibility?: (visible: boolean) => void,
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

const titleKeys = {
  possibilities: 'overview.artifact.possibilityTitle',
  'health-summary': 'ragConversation.conversation.healthSummary.title',
} as const;

export function OverviewReportLauncher({
  kind,
  savedDate,
  receipt,
  startupPreview,
  onOpen,
}: {
  readonly kind: OverviewReportKind;
  readonly savedDate?: string;
  readonly receipt?: StartupOverviewCommittedGroup;
  readonly startupPreview?: boolean;
  readonly onOpen: () => void;
}) {
  useStartupOverviewGroupReceipt(
    kind === 'possibilities' ? 'possibility' : 'healthSummary',
    receipt,
  );
  const title = t(titleKeys[kind]);
  const [, month, day] = savedDate?.split('T')[0]?.split('-') ?? [];
  const date = month && day ? `${Number(month)}/${Number(day)}` : undefined;
  return (
    <View
      style={styles.launcher}
      testID={`overview-analysis-launcher-${kind}-${startupPreview ? 'startup' : 'live'}`}
    >
      <AppText accessibilityRole="header">{title}</AppText>
      {date ? <AppText>{date}</AppText> : null}
      <AppButton
        testID={`overview-open-analysis-${kind}`}
        title={t('overview.analysis.open')}
        accessibilityHint={title}
        variant="secondary"
        onPress={onOpen}
      />
    </View>
  );
}

export function OverviewReportDetail({
  kind,
  onBack,
  children,
}: {
  readonly kind: OverviewReportKind;
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  return (
    <View style={styles.detail} testID={`overview-analysis-${kind}`}>
      <AppButton
        testID="overview-analysis-back"
        title={t('overview.analysis.back')}
        variant="secondary"
        onPress={onBack}
      />
      <PageHeading accessibilityFocusKey={kind}>
        {t(titleKeys[kind])}
      </PageHeading>
      <OverviewReportDetailContext.Provider value={true}>
        {children}
      </OverviewReportDetailContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  launcher: { gap: appSpacing.sm, alignSelf: 'stretch' },
  detail: { flex: 1, paddingVertical: appSpacing.md, gap: appSpacing.md },
});
