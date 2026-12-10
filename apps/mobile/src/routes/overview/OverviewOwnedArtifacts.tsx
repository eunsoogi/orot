import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';
import { StartupVisitPreviewReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { SummarySourceNavigation } from './OverviewHealthSummaryResult';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import type { Appointment } from '@orot/domain';
import { useColorScheme } from 'react-native';
import {
  OverviewReportDetail,
  OverviewReportLauncher,
  OverviewRetainedDashboard,
  useOverviewReportNavigation,
} from './OverviewReportNavigation';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from './useOverviewVisitQuestionsArtifact';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { useRetainedRouteOwner } from '../../navigation/useRetainedRouteOwner';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { useOverviewSavedVisitPreviewState } from './useOverviewSavedVisitPreview';
import { useOverviewDailyReportArtifact } from './useOverviewDailyReportArtifact';

const OverviewOwnedTemplates = createContext<{
  daily?: ReactElement;
  summary?: ReactElement;
  possibility?: ReactElement;
}>({});
export const useOverviewOwnedTemplates = () =>
  useContext(OverviewOwnedTemplates);

type VisitContext = Omit<OverviewVisitQuestionsOwner, 'appointment' | 'theme'>;
const OverviewVisitOwner = createContext<VisitContext | undefined>(undefined);

type VisitOutlet = {
  readonly appointment: Appointment | null;
  readonly appointmentState: 'loading' | 'ready' | 'failed';
  readonly loadSaved?: AiFeatureServices['loadSavedVisitQuestions'];
  readonly render: (visit?: ReactElement) => ReactElement;
};

/** The widget is owned by the live dashboard, and its exact appointment is owned by the existing route. */
export function OverviewVisitArtifactBoundary(props: VisitOutlet) {
  const owner = useContext(OverviewVisitOwner);
  return owner ? <OwnedVisit {...props} owner={owner} /> : props.render();
}

function OwnedVisit({
  owner,
  appointment,
  appointmentState,
  loadSaved,
  render,
}: VisitOutlet & { owner: VisitContext }) {
  const dark = useColorScheme() === 'dark';
  const saved = useOverviewSavedVisitPreviewState({
    appointment,
    loadSaved,
    active: owner.active,
    actionsCurrent: owner.actionsCurrent,
    ownership: owner.ownership,
  });
  const visit = useOverviewVisitQuestionsArtifact(
    {
      ...owner,
      appointment,
      theme: createNextVisitQuestionsTheme(dark),
    },
    saved.content,
    saved.status === 'pending',
    saved.reload,
  );
  // Only the appointment owner can certify the no-appointment branch.
  const preview =
    appointmentState === 'loading'
      ? undefined
      : appointmentState === 'failed'
        ? 'unavailable'
        : !appointment || saved.status === 'empty'
          ? 'verified-empty'
          : saved.status === 'populated'
            ? 'ready'
            : saved.status === 'unavailable'
              ? 'unavailable'
              : undefined;
  return (
    <StartupVisitPreviewReceipt.Provider value={preview}>
      {render(visit)}
    </StartupVisitPreviewReceipt.Provider>
  );
}

/** The dashboard uses the same real request store as its composer, never a parallel generation lane. */
export function OverviewOwnedArtifacts({
  children,
  isCurrent,
  retainedPresentation,
  ownership,
  services,
  onOpenSource,
  prepare,
  dedicatedReportAnalysis = false,
  onReportAnalysisVisibility,
}: {
  readonly children: ReactNode;
  readonly isCurrent?: () => boolean;
  readonly retainedPresentation?: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly services: AiFeatureServices;
  readonly onOpenSource: SummarySourceNavigation['onOpenSource'];
  readonly prepare: OverviewVisitQuestionsOwner['prepare'];
  readonly dedicatedReportAnalysis?: boolean;
  readonly onReportAnalysisVisibility?: (visible: boolean) => void;
}) {
  const store = useConversationSessions();
  const { dataCurrent, ...reportOwner } = useRetainedRouteOwner(
    ownership,
    isCurrent,
    retainedPresentation,
  );
  const { actionsCurrent } = reportOwner;
  const openReportSource = useCallback<SummarySourceNavigation['onOpenSource']>(
    (...args) => {
      if (actionsCurrent()) onOpenSource(...args);
    },
    [actionsCurrent, onOpenSource],
  );
  const active = reportOwner.active;
  const runtimeActive = useAppRuntimeActive();
  // The startup preview stays until the live widget settles, whichever
  // conversation the live store attaches.
  const startup = useStartupOverviewReportViews();
  const health = useOverviewOwnedHealthWidgets({
    ...reportOwner,
    active: active && runtimeActive,
    isCurrent: dataCurrent,
    store,
    services,
    onOpenSource: openReportSource,
  });
  // Once live presentation has committed, later refreshes must not revive
  // a retired startup receipt even on this same retained route.
  const handedOff = useRef({ summary: false, possibility: false });
  useLayoutEffect(() => {
    if (runtimeActive && health.summarySettled)
      handedOff.current.summary = true;
    if (runtimeActive && health.possibilitySettled)
      handedOff.current.possibility = true;
  }, [runtimeActive, health.summarySettled, health.possibilitySettled]);
  const daily = useOverviewDailyReportArtifact({
    ...reportOwner,
    store,
    services,
    onOpenSource: openReportSource,
  });
  const keepStaged = (kind: 'summary' | 'possibility', settled: boolean) =>
    active && !handedOff.current[kind] && (!runtimeActive || !settled);
  const useStagedSummary = keepStaged('summary', health.summarySettled);
  const useStagedPossibility = keepStaged(
    'possibility',
    health.possibilitySettled,
  );
  const stagedSummary = useStagedSummary ? startup.summary : undefined;
  const stagedPossibility = useStagedPossibility
    ? startup.possibility
    : undefined;
  const summary = stagedSummary ?? health.summary;
  const possibility = stagedPossibility ?? health.possibility;
  const { report, open, close } = useOverviewReportNavigation(
    actionsCurrent,
    onReportAnalysisVisibility,
  );
  const visitOwner = { ...reportOwner, store, services, onOpenSource, prepare };
  const checkSources =
    active &&
    runtimeActive &&
    (health.summaryReceipt === 'verified-empty' ||
      health.possibilityReceipt === 'verified-empty');
  return (
    <OverviewOwnedTemplates.Provider
      value={{
        daily,
        summary: dedicatedReportAnalysis ? (
          <OverviewReportLauncher
            kind="health-summary"
            startupPreview={Boolean(stagedSummary)}
            savedDate={
              (useStagedSummary && startup.summarySavedDate) ||
              health.summarySavedDate
            }
            receipt={
              (useStagedSummary && startup.summaryReceipt) ||
              health.summaryReceipt
            }
            onOpen={() => open('health-summary')}
          />
        ) : (
          summary
        ),
        possibility: dedicatedReportAnalysis ? (
          <OverviewReportLauncher
            kind="possibilities"
            startupPreview={Boolean(stagedPossibility)}
            savedDate={
              (useStagedPossibility && startup.possibilitySavedDate) ||
              health.possibilitySavedDate
            }
            receipt={
              (useStagedPossibility && startup.possibilityReceipt) ||
              health.possibilityReceipt
            }
            onOpen={() => open('possibilities')}
          />
        ) : (
          possibility
        ),
      }}
    >
      <OverviewVisitOwner.Provider value={visitOwner}>
        {dedicatedReportAnalysis ? (
          <OverviewRetainedDashboard
            hidden={Boolean(report)}
            checkSources={checkSources}
          >
            {children}
          </OverviewRetainedDashboard>
        ) : (
          children
        )}
        {report ? (
          <OverviewReportDetail kind={report} onBack={close}>
            {report === 'health-summary' ? summary : possibility}
          </OverviewReportDetail>
        ) : null}
      </OverviewVisitOwner.Provider>
    </OverviewOwnedTemplates.Provider>
  );
}
