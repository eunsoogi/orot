import { createContext, useContext } from 'react';
import type { ReactElement } from 'react';
import type {
  AiFeatureFlowScreenProps,
  VisitQuestionsRenderInput,
} from '../AiFeatureFlowScreenTypes';
import { useAiFeatureScreenNavigationState } from '../useAiFeatureNavigationState';

type RenderVisitModule = (input: VisitQuestionsRenderInput) => ReactElement;

/** The module that the mocked flow screen draws. */
export const RetainedVisitModule = createContext<RenderVisitModule | null>(
  null,
);

/** Stands in for `AiFeatureFlowScreen`. No app route draws the older question
 * module, so a test draws it here, under the shipping flow, overlays and services. */
export function RetainedVisitFlowScreen(props: AiFeatureFlowScreenProps) {
  const renderModule = useContext(RetainedVisitModule);
  // Leaving only hides the module; its session keeps the work.
  useAiFeatureScreenNavigationState(
    props.navigationRouteKey,
    {
      hasUnsavedChanges: false,
      isRecording: false,
      hasOngoingOperation: false,
    },
    0,
    props.onFeatureNavigationStateChange,
  );
  if (!renderModule) throw new Error('No visit module to draw.');
  const { services } = props;
  return renderModule({
    navigationRouteKey: props.navigationRouteKey,
    onBack: props.onBack,
    onOpenProviderSelection: props.onOpenProviderSelection,
    onOpenSource: props.onOpenSource,
    onRouteStateChange: () => {},
    resolveSelectedAi: props.resolveSelectedAi,
    confirmConsent: props.confirmConsent,
    consent: props.consent,
    resolveSource: services.resolveSource,
    generatedArtifactTools: services.generatedArtifactTools,
    registerVisitQuestionSource: services.registerVisitQuestionSource,
    selectedAiRevision: props.selectedAiRevision,
    loadSavedVisitQuestions: services.loadSavedVisitQuestions,
  });
}
