import type { TaskResponderInput } from './contracts';
import type { RuntimeContext } from './runtimeContext';
import { embeddedResultCitationDecoder } from './citationSchema';
import { stagedConsultedDecoder } from './stagedConsultedFinal';
import { stagedFinalEvidenceDecoder } from './stagedFinalEvidenceProjection';

/** Pick precisely one app-owned codec. An unqualified consulted body cannot
 * fall back to the historical alias decoder or report its shape as ordinary. */
export function stagedResponderDecoderArgs<TResult>(
  context: RuntimeContext<TResult>,
  input: TaskResponderInput,
  correctionCap?: number,
) {
  const consulted = stagedConsultedDecoder(input);
  return [
    consulted ??
      stagedFinalEvidenceDecoder(context, input, correctionCap) ??
      embeddedResultCitationDecoder(context.options.task, input),
    consulted ? 'consulted_shape' : undefined,
  ] as const;
}
