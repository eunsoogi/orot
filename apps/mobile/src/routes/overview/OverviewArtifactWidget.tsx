import {
  StartupVisitPreviewReceipt,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import { useContext } from 'react';
import { OverviewReportInGridCard } from './OverviewReportGridCard';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ConversationIntent } from '../../aiFeatures/integration/conversationIntent';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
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
    readonly displayOnly?: boolean;
    /** Read again after a failed read; omit when a re-read cannot help. */
    readonly onRetry?: () => void;
    /** The widget's subject does not exist (Visit Questions without a
     * selected appointment), so the owner withholds the whole card. The
     * startup receipt is still committed: hiding is not a pending read. */
    readonly hidden?: boolean;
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

const roles = {
  'visit-questions': {
    create: 'overview.artifact.visitCreate',
    empty: 'overview.artifact.visitEmpty',
  },
  'daily-report': {
    create: 'overview.artifact.dailyCreate',
    empty: 'overview.artifact.dailyEmpty',
  },
  possibilities: {
    create: 'overview.artifact.possibilityCreate',
    empty: 'overview.artifact.possibilityEmpty',
  },
  'health-summary': {
    create: 'overview.artifact.summaryCreate',
    empty: 'overview.artifact.summaryEmpty',
  },
} as const;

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
  const retry = state.status === 'error' && !displayOnly && props.onRetry;
  const role = roles[intent];
  const testID = `overview-artifact-${intent}`;
  const contained = useContext(OverviewReportInGridCard);
  const savedPreview = useContext(StartupVisitPreviewReceipt);
  const group =
    intent === 'daily-report'
      ? 'dailySummary'
      : intent === 'health-summary'
        ? 'healthSummary'
        : intent === 'visit-questions'
          ? 'savedVisitQuestions'
          : undefined;
  useStartupOverviewGroupReceipt(
    group,
    state.status === 'loading'
      ? undefined
      : intent === 'visit-questions'
        ? !savedPreview
          ? undefined
          : state.status === 'settled'
            ? savedPreview === 'unavailable'
              ? 'unavailable'
              : 'ready'
            : state.status === 'error' || state.status === 'ineligible'
              ? 'unavailable'
              : savedPreview === 'verified-empty'
                ? 'verified-empty'
                : undefined
        : state.status === 'settled'
          ? 'ready'
          : state.status === 'empty'
            ? 'verified-empty'
            : 'unavailable',
  );
  if (props.hidden) return null;
  const loading = state.status === 'loading';
  // The authorized live editor supplies its own Regenerate action.
  const ownsCreateAction =
    props.intent === 'visit-questions' &&
    props.state.status === 'settled' &&
    props.state.artifact.ownsCreateAction;
  return (
    <View style={contained ? styles.contained : styles.widget} testID={testID}>
      <OverviewArtifactHeading
        intent={intent}
        reportDate={
          props.intent === 'daily-report' && props.state.status === 'settled'
            ? props.state.artifact.reportDate
            : undefined
        }
      />
      {state.status === 'settled' ? (
        <View style={styles.body} testID={`${testID}-body`}>
          {renderArtifact(props, testID)}
        </View>
      ) : state.status === 'unsaved' ? (
        <OverviewUnsavedHealthSummary
          {...state}
          testID={testID}
          disabled={disabled}
        />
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
      <OverviewArtifactRetry testID={testID} onRetry={retry || undefined} />
      {!displayOnly && !ownsCreateAction ? (
        <AppButton
          testID={`${testID}-create`}
          title={t(role.create)}
          variant="secondary"
          // A saved-report read never spins or locks creation; only the
          // user's own generation does, the same on every card (#3172).
          disabled={disabled}
          busy={actionBusy}
          onPress={() => onCreate(intent)}
        />
      ) : null}
    </View>
  );
}
