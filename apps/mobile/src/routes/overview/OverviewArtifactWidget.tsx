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
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';
import { HealthSummaryCard } from '../../ragConversation/HealthSummaryCard';
import { OverviewUnsavedHealthSummary } from './OverviewUnsavedHealthSummary';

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
    /** Current imported documents the saved summary does not reflect, with the reason. */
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
        <>
          <HealthSummaryCard
            {...props.state.artifact.summary}
            showCitations={!props.displayOnly}
            presentation="reader"
            testIDPrefix={testID}
          />
          {props.state.artifact.documentNotices?.map((notice, index) => (
            <AppText
              key={notice}
              style={styles.caption}
              testID={`${testID}-document-notice-${index}`}
            >
              {notice}
            </AppText>
          ))}
        </>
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
      {!displayOnly && !ownsCreateAction ? (
        <AppButton
          testID={`${testID}-create`}
          title={t(role.create)}
          variant="secondary"
          disabled={disabled || loading}
          busy={loading || actionBusy}
          onPress={() => onCreate(intent)}
        />
      ) : null}
    </View>
  );
}
