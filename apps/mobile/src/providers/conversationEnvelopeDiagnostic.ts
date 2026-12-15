import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { providerDiagnostic } from './diagnostics';

/** The Plan text envelope has a native presence-only diagnostic. This never
 * inspects content, authorizes a model or changes how an answer is decoded. */
export function conversationEnvelopeDiagnostic(
  provider: LanguageModelProvider,
): MultiAgentWorkflowOptions['decodedPropertyProbe'] {
  if (
    !provider.id.startsWith('chatgpt-plan:') ||
    provider.capabilities.structuredOutput
  )
    return undefined;
  return {
    property: 'a2uiFrames',
    report(outcome) {
      providerDiagnostic('rag', 'conversation_a2ui_plan_envelope', outcome);
    },
  };
}
