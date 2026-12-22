import { useContext } from 'react';
import { OverviewReportArtifactFrame } from './OverviewReportArtifactFrame';
import { OverviewReportInGridCard } from './OverviewReportGridCard';
import type { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ConversationIntent } from '../../aiFeatures/integration/conversationIntent';
import { t } from '../../i18n';
import {
  OverviewArtifactHeading,
  overviewArtifactDate,
} from './OverviewArtifactHeading';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';

/** Health Record Summary was removed from At a Glance; its slot is the
 * Health Pattern Finder launcher, which is not an artifact widget. */
export type OverviewArtifactIntent = Extract<
  ConversationIntent,
  'visit-questions' | 'daily-report' | 'possibilities'
>;

type ReportContent = {
  readonly report: ConversationReport;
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
};

type WidgetState<Intent extends OverviewArtifactIntent> =
  | {
      readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
    }
  | { readonly status: 'settled'; readonly artifact: Artifacts[Intent] };

export type OverviewArtifactWidgetProps = {
  [Intent in OverviewArtifactIntent]: {
    readonly intent: Intent;
    readonly state: WidgetState<Intent>;
    readonly onCreate: (intent: OverviewArtifactIntent) => void;
    readonly disabled?: boolean;
    readonly message?: import('../../i18n').TranslationKey;
    /** Keep generation feedback independent of the archive result. */
    readonly notice?: string;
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

function renderArtifact(props: OverviewArtifactWidgetProps) {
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

export function OverviewArtifactWidget(props: OverviewArtifactWidgetProps) {
  const { intent, state, onCreate, disabled, actionBusy, displayOnly } = props;
  const testID = `overview-artifact-${intent}`;
  const contained = useContext(OverviewReportInGridCard);
  useOverviewArtifactReceipt(intent, state.status);
  const ownsCreateAction =
    props.intent === 'visit-questions' &&
    props.state.status === 'settled' &&
    props.state.artifact.ownsCreateAction;
  return (
    <OverviewReportArtifactFrame
      appearance={contained ? 'contained' : 'widget'}
      testID={testID}
    >
      <OverviewArtifactHeading
        intent={intent}
        reportDate={overviewArtifactDate(props)}
      />
      {state.status === 'settled' ? (
        <View style={styles.body} testID={`${testID}-body`}>
          {renderArtifact(props)}
        </View>
      ) : state.status === 'empty' && props.notice && !displayOnly ? null : (
        <OverviewArtifactStatus
          intent={intent}
          status={state.status}
          testID={testID}
          displayOnly={displayOnly}
          generationBusy={actionBusy}
          archiveEmptyVerified={props.verifiedEmptyAnalysis}
          message={props.message}
          onRetry={props.onRetry}
        />
      )}
      {!displayOnly && props.notice ? (
        <AppText accessibilityRole="alert" testID={testID + '-notice'}>
          {props.notice}
        </AppText>
      ) : null}
      {!displayOnly && !ownsCreateAction ? (
        <OverviewArtifactCreateAction
          testID={`${testID}-create`}
          title={t(overviewArtifactCopy[intent].create)}
          disabled={disabled}
          busy={actionBusy}
          blocked={props.blocked}
          onPress={() => onCreate(intent)}
        />
      ) : null}
    </OverviewReportArtifactFrame>
  );
}
