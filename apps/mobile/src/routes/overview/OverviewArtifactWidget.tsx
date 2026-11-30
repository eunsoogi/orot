import { useContext } from 'react';
import { OverviewReportInGridCard } from './OverviewReportGridCard';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ConversationIntent } from '../../aiFeatures/integration/conversationIntent';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';
import { HealthSummaryCard } from '../../ragConversation/HealthSummaryCard';

export type OverviewArtifactIntent = Extract<
  ConversationIntent,
  'visit-questions' | 'daily-report' | 'possibilities' | 'health-summary'
>;

type ReportContent = {
  readonly report: ConversationReport;
  /** Existing owner-rendered date/version and source controls, never inferred from prose. */
  readonly metadata?: ReactNode;
  readonly sources?: ReactNode;
};

type Artifacts = {
  /** Pass the existing authorized editor; this widget does not own or create another draft. */
  readonly 'visit-questions': { readonly editor: ReactElement };
  readonly 'daily-report': ReportContent;
  readonly possibilities: ReportContent;
  readonly 'health-summary': {
    readonly summary: Omit<
      ComponentProps<typeof HealthSummaryCard>,
      'presentation' | 'testIDPrefix'
    >;
  };
};

type WidgetState<Intent extends OverviewArtifactIntent> =
  | { readonly status: 'empty' | 'loading' | 'error' | 'ineligible' }
  | { readonly status: 'settled'; readonly artifact: Artifacts[Intent] };

export type OverviewArtifactWidgetProps = {
  [Intent in OverviewArtifactIntent]: {
    readonly intent: Intent;
    readonly state: WidgetState<Intent>;
    readonly onCreate: (intent: OverviewArtifactIntent) => void;
    readonly disabled?: boolean;
  };
}[OverviewArtifactIntent];

const roles = {
  'visit-questions': {
    title: 'overview.artifact.visitTitle',
    create: 'overview.artifact.visitCreate',
    empty: 'overview.artifact.visitEmpty',
    symbol: 'checklist',
    accent: appColors.primaryText,
    badge: appColors.primarySoft,
  },
  'daily-report': {
    title: 'dailyReport.title',
    create: 'overview.artifact.dailyCreate',
    empty: 'overview.artifact.dailyEmpty',
    symbol: 'calendar',
    accent: appColors.green,
    badge: appColors.greenSoft,
  },
  possibilities: {
    title: 'conversationTemplate.possibilities.title',
    create: 'overview.artifact.possibilityCreate',
    empty: 'overview.artifact.possibilityEmpty',
    symbol: 'doc.text.magnifyingglass',
    accent: appColors.purple,
    badge: appColors.purpleSoft,
  },
  'health-summary': {
    title: 'ragConversation.conversation.healthSummary.title',
    create: 'overview.artifact.summaryCreate',
    empty: 'overview.artifact.summaryEmpty',
    symbol: 'heart.text.square',
    accent: appColors.pink,
    badge: appColors.pinkSoft,
  },
} as const;

function renderArtifact(props: OverviewArtifactWidgetProps, testID: string) {
  if (props.state.status !== 'settled') return null;
  switch (props.intent) {
    case 'visit-questions':
      return props.state.artifact.editor;
    case 'health-summary':
      return (
        <HealthSummaryCard
          {...props.state.artifact.summary}
          presentation="reader"
          testIDPrefix={testID}
        />
      );
    case 'daily-report':
    case 'possibilities': {
      const { report, metadata, sources } = props.state.artifact;
      return (
        <>
          {metadata}
          <ConversationReportText report={report} showTitle={false} />
          {sources}
        </>
      );
    }
  }
}

/** Share validated artifact renderers with Conversation. This surface neither
 * creates nor loads an artifact; the one app-owned dispatch provides its state. */
export function OverviewArtifactWidget(props: OverviewArtifactWidgetProps) {
  const { intent, state, onCreate, disabled } = props;
  const role = roles[intent];
  const testID = `overview-artifact-${intent}`;
  const contained = useContext(OverviewReportInGridCard);
  const loading = state.status === 'loading';
  return (
    <View style={contained ? styles.contained : styles.widget} testID={testID}>
      {/* The established Visit editor already supplies its own heading. */}
      {intent !== 'visit-questions' || state.status !== 'settled' ? (
        <View style={styles.heading}>
          <View style={[styles.badge, { backgroundColor: role.badge }]}>
            <AppSymbol name={role.symbol} color={role.accent} />
          </View>
          <AppText accessibilityRole="header" style={styles.title}>
            {t(role.title)}
          </AppText>
        </View>
      ) : null}
      {state.status === 'settled' ? (
        <View style={styles.body} testID={`${testID}-body`}>
          {renderArtifact(props, testID)}
        </View>
      ) : (
        <AppText
          accessibilityRole={state.status === 'error' ? 'alert' : undefined}
          accessibilityLiveRegion={state.status === 'empty' ? 'none' : 'polite'}
          style={styles.caption}
        >
          {t(
            loading
              ? 'overview.artifact.loading'
              : state.status === 'error'
                ? 'overview.artifact.error'
                : state.status === 'ineligible' && intent === 'visit-questions'
                  ? 'nextVisit.appointment.none'
                  : role.empty,
          )}
        </AppText>
      )}
      <AppButton
        testID={`${testID}-create`}
        title={t(role.create)}
        variant="secondary"
        disabled={disabled}
        busy={loading}
        onPress={() => onCreate(intent)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  contained: { gap: 12, minWidth: 0 },
  widget: {
    backgroundColor: appColors.overviewWidgetSurface,
    borderColor: appColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 16,
    gap: 12,
    minWidth: 0,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flexShrink: 1,
    color: appColors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  body: { minWidth: 0, gap: 10 },
  caption: { color: appColors.secondary },
});
