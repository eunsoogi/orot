import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';
import { StartupVisitPreviewReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { SummarySourceNavigation } from './OverviewHealthSummaryResult';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import type { Appointment } from '@orot/domain';
import { useColorScheme } from 'react-native';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from './useOverviewVisitQuestionsArtifact';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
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
    ownership: owner.ownership,
  });
  const visit = useOverviewVisitQuestionsArtifact(
    {
      ...owner,
      appointment,
      theme: createNextVisitQuestionsTheme(dark),
    },
    saved.content,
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
}: {
  readonly children: ReactNode;
  readonly isCurrent?: () => boolean;
  readonly retainedPresentation?: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly services: AiFeatureServices;
  readonly onOpenSource: SummarySourceNavigation['onOpenSource'];
  readonly prepare: OverviewVisitQuestionsOwner['prepare'];
}) {
  const store = useConversationSessions();
  const actionsCurrent = useCallback(
    () => ownership?.isCurrent() === true && isCurrent?.() === true,
    [ownership, isCurrent],
  );
  // The sibling tab covers this mounted root without changing its report owner.
  // Read receipts stay protected and subscribed; only the selected tab can act.
  const reportCurrent = useCallback(
    () =>
      actionsCurrent() || (!!ownership && retainedPresentation?.() === true),
    [actionsCurrent, ownership, retainedPresentation],
  );
  const reportOwnership = useMemo(
    () =>
      ownership && { isCurrent: reportCurrent, subscribe: ownership.subscribe },
    [ownership, reportCurrent],
  );
  const openReportSource = useCallback<SummarySourceNavigation['onOpenSource']>(
    (...args) => {
      if (actionsCurrent()) onOpenSource(...args);
    },
    [actionsCurrent, onOpenSource],
  );
  const reportOwner = {
    active: reportCurrent(),
    ownership: reportOwnership,
    actionsCurrent,
  };
  const active = reportOwner.active;
  const runtimeActive = useAppRuntimeActive();
  const startup = useStartupOverviewReportViews();
  const health = useOverviewOwnedHealthWidgets({
    ...reportOwner,
    active: active && runtimeActive,
    isCurrent: reportCurrent,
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
  return (
    <OverviewOwnedTemplates.Provider
      value={{
        daily,
        summary:
          active &&
          startup.summary &&
          !handedOff.current.summary &&
          (!runtimeActive || !health.summarySettled)
            ? startup.summary
            : health.summary,
        possibility:
          active &&
          startup.possibility &&
          !handedOff.current.possibility &&
          (!runtimeActive || !health.possibilitySettled)
            ? startup.possibility
            : health.possibility,
      }}
    >
      <OverviewVisitOwner.Provider
        value={{
          active: actionsCurrent(),
          ownership,
          store,
          services,
          onOpenSource,
          prepare,
        }}
      >
        {children}
      </OverviewVisitOwner.Provider>
    </OverviewOwnedTemplates.Provider>
  );
}
