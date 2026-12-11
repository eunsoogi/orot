import {
  useCallback,
  useContext,
  useRef,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';
import { OverviewVisitSelectionContext } from './overview/overviewVisitSelection';
import { ConversationOverviewContent } from '../ragConversation/ConversationOverviewContent';
import { DailyShellOrigin } from './overview/dailyShellRegistration';
import { AppConversationScene } from './AppConversationScene';

/** Only the retained root slot carries Overview data into the shared Conversation scene. */
export function AppCanonicalConversationScene({
  dashboard,
  isOwnOverviewAnalysisCover,
  services,
  ...scene
}: ComponentProps<typeof AppConversationScene> & {
  readonly dashboard?: ReactNode;
  readonly isOwnOverviewAnalysisCover?: () => boolean;
}) {
  const cover = useRef(isOwnOverviewAnalysisCover);
  cover.current = isOwnOverviewAnalysisCover;
  const retainsOverviewAnalysis = useCallback(
    () => cover.current?.() === true,
    [],
  );
  const [reportAnalysisVisible, setReportAnalysisVisible] = useState(false);
  const capture = useContext(OverviewVisitSelectionContext)?.capture;
  const canonical = scene.defaultConversation === true;
  const hasDashboard = Boolean(dashboard);
  const routeCurrent = scene.isEntryCurrent;
  const scopedServices = useMemo((): AiFeatureServices => {
    if (!canonical) return services;
    return {
      ...services,
      sendRagMessage(question, history, signal, observer, entryContext) {
        const shown =
          hasDashboard && routeCurrent?.() === true
            ? (capture?.() ?? null)
            : null;
        return services.sendRagMessage(
          question,
          history,
          signal,
          {
            ...observer,
            overviewVisitSelection: shown && {
              matches: shown.matches,
              current: () => routeCurrent?.() === true && shown.current(),
            },
          },
          entryContext,
        );
      },
    };
  }, [canonical, capture, hasDashboard, routeCurrent, services]);
  return (
    <ConversationOverviewContent.Provider
      value={
        dashboard
          ? {
              body: dashboard,
              ownership: scene.actions.ownership,
              dedicatedReportAnalysis: true,
              isOwnOverviewAnalysisCover: retainsOverviewAnalysis,
              openReportAnalysis: kind => {
                const destination =
                  kind === 'health-summary'
                    ? 'overview-health-summary'
                    : 'overview-disease-possibilities';
                if (scene.actions.pushOwned) {
                  scene.actions.pushOwned(destination);
                } else if (scene.actions.ownership?.isCurrent() === true) {
                  scene.actions.push(destination);
                }
              },
              reportAnalysisVisible,
              setReportAnalysisVisible,
            }
          : null
      }
    >
      <DailyShellOrigin.Provider
        value={canonical ? scene.actions.route : undefined}
      >
        <AppConversationScene {...scene} services={scopedServices} />
      </DailyShellOrigin.Provider>
    </ConversationOverviewContent.Provider>
  );
}
