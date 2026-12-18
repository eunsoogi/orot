import type { LanguageModelRequest } from '@orot/model-runtime';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { observeModelStage } from './modelStageDiagnostics';
import type { RuntimeContext } from './runtimeContext';

/** Keep route-specific native phase labels distinct from real evidence-search
 * activity. No model content or call identities cross the observer boundary. */
export function stagedAnalysisModelDispatch<T>(context: RuntimeContext<T>) {
  return (
    stage:
      'staged_consulted_scout_wait' | 'staged_consulted_read_wait' | 'staged_consulted_writer_wait',
    request: LanguageModelRequest,
  ) => {
    const invoke = () => callModelWithEvidenceFreshness(context, request);
    return context.options.task.stagedConsultedResult
      ? observeModelStage(context.options.onModelStage, stage, invoke)
      : invoke();
  };
}
