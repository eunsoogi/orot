import { reportReadingLayout } from '../../layout/reportReadingLayout';
import { useContext } from 'react';
import {
  OverviewReportDetailContext,
  useOverviewInitialAnalysisPanel,
} from './OverviewReportNavigation';
import { OverviewReportInGridCard } from './OverviewReportGridCard';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ConversationIntent } from '../../aiFeatures/integration/conversationIntent';
import { t } from '../../i18n';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';
import { HealthSummaryCard } from '../../ragConversation/HealthSummaryCard';
import { OverviewUnsavedHealthSummary } from './OverviewUnsavedHealthSummary';
import { OverviewSummaryArtifact } from './OverviewDocumentNotices';

export type OverviewArtifactIntent = Extract<
  ConversationIntent,
  'visit-questions' | 'daily-report' | 'possibilities' | 'health-summary'
>;

type ReportContent = {
  readonly report: ConversationReport;
  /** Existing owner-rendered metadata and source controls, never inferred from prose. */
  readonly metadata?: ReactNode;
  readonly sources?: ReactNode;
};

type Artifacts = {
  /** Pass the existing authorized editor; this widget does not own or create another draft. */
  readonly 'visit-questions': {
    readonly editor: ReactElement;
    readonly ownsCreateAction?: boolean;
    readonly showGenerationError?: boolean;
  };
  readonly 'daily-report': ReportContent & { readonly reportDate?: string };
  readonly possibilities: ReportContent;
  readonly 'health-summary': {
    readonly summary: Omit<
      ComponentProps<typeof HealthSummaryCard>,
      'presentation' | 'testIDPrefix'
    >;
    readonly documentNotices?: readonly string[];
  };
};

type WidgetState<Intent extends OverviewArtifactIntent> =
  | {
      readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
    }
  | { readonly status: 'settled'; readonly artifact: Artifacts[Intent] }
  | (Intent extends 'health-summary'
      ? Pick<
          ComponentProps<typeof OverviewUnsavedHealthSummary>,
          'reason' | 'saveRetry'
        > & {
          readonly status: 'unsaved';
        }
      : never);

export type OverviewArtifactWidgetProps = {
  [Intent in OverviewArtifactIntent]: {
    readonly intent: Intent;
    readonly state: WidgetState<Intent>;
    readonly onCreate: (intent: OverviewArtifactIntent) => void;
    readonly disabled?: boolean;
    /** Generation progress is action-local, never an archive read or error. */
    readonly actionBusy?: boolean;
    /** Exact live archive confirmed no saved analysis for this owner. */
    readonly verifiedEmptyAnalysis?: boolean;
    readonly displayOnly?: boolean;
    /** Read again after a failed read; omit when a re-read cannot help. */
    readonly onRetry?: () => void;
    /** Why `disabled` is set; a disabled action always states its reason. */
    readonly blocked?: OverviewWidgetBlockedState;
  };
}[OverviewArtifactIntent];

/** Present retained content without a duplicate empty state or creation action. */
export function visitState(
  status: 'empty' | 'loading' | 'error' | 'ineligible',
  editor: ReactElement | undefined,
  ownsCreateAction: boolean,
): WidgetState<'visit-questions'> {
  return editor
    ? {
        status: 'settled',
        artifact: {
          editor,
          ownsCreateAction,
          showGenerationError: !ownsCreateAction && status === 'error',
        },
      }
    : { status };
}

function renderArtifact(props: OverviewArtifactWidgetProps, testID: string) {
  if (props.state.status !== 'settled') return null;
  switch (props.intent) {
    case 'visit-questions':
      return (
        <>
          {props.state.artifact.showGenerationError ? (
            <AppText accessibilityRole="alert" style={styles.caption}>
              {t('overview.artifact.error')}
            </AppText>
          ) : null}
          {props.state.artifact.editor}
        </>
      );
    case 'health-summary':
      return (
        <OverviewSummaryArtifact
          {...props.state.artifact}
          displayOnly={props.displayOnly}
          testID={testID}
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
  const { intent, state, onCreate, disabled, actionBusy, displayOnly } = props;
  const testID = `overview-artifact-${intent}`;
  const contained = useContext(OverviewReportInGridCard);
  const reportDetail = useContext(OverviewReportDetailContext);
  const initialAnalysis = useOverviewInitialAnalysisPanel(
    intent === 'health-summary' &&
      state.status === 'empty' &&
      props.verifiedEmptyAnalysis === true &&
      !displayOnly &&
      (!disabled || actionBusy === true),
  );
  const healthDetail = reportDetail && intent === 'health-summary';
  // Use the same bare status surface as Disease; saved and unsaved report
  // bodies keep their own frame, as does the shared verified-empty panel.
  const statusOnly =
    healthDetail && state.status !== 'settled' && state.status !== 'unsaved';
  useOverviewArtifactReceipt(intent, state.status);
  // The authorized live editor supplies its own Regenerate action.
  const ownsCreateAction =
    props.intent === 'visit-questions' &&
    props.state.status === 'settled' &&
    props.state.artifact.ownsCreateAction;
  return (
    <View
      style={
        initialAnalysis
          ? styles.initialAnalysisPanel
          : contained || statusOnly
            ? styles.contained
            : [
                styles.widget,
                healthDetail && [
                  styles.borderlessAnalysis,
                  state.status === 'settled'
                    ? reportReadingLayout.panelInsets
                    : reportReadingLayout.insideColumn,
                ],
              ]
      }
      testID={testID}
    >
      <OverviewArtifactHeading
        intent={intent}
        reportDate={
          props.intent === 'daily-report' && props.state.status === 'settled'
            ? props.state.artifact.reportDate
            : undefined
        }
      />
      {state.status === 'settled' ? (
        <View
          style={[
            styles.body,
            reportDetail &&
              intent === 'health-summary' &&
              reportReadingLayout.sections,
          ]}
          testID={`${testID}-body`}
        >
          {renderArtifact(props, testID)}
        </View>
      ) : state.status === 'unsaved' ? (
        <OverviewUnsavedHealthSummary
          {...state}
          testID={testID}
          disabled={disabled}
        />
      ) : (
        <OverviewArtifactStatus
          intent={intent}
          status={state.status}
          testID={testID}
          displayOnly={displayOnly}
          generationBusy={actionBusy}
          archiveEmptyVerified={props.verifiedEmptyAnalysis}
          emphasizeEmpty={initialAnalysis}
          onRetry={props.onRetry}
        />
      )}
      {!displayOnly && !ownsCreateAction ? (
        <OverviewArtifactCreateAction
          testID={`${testID}-create`}
          title={t(overviewArtifactCopy[intent].create)}
          // A saved-report read never spins or locks creation; only the
          // user's own generation does, the same on every card (#3172).
          disabled={disabled}
          busy={actionBusy}
          blocked={props.blocked}
          onPress={() => onCreate(intent)}
        />
      ) : null}
    </View>
  );
}
