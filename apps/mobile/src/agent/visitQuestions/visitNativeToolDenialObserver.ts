import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';

type Observer = NonNullable<MultiAgentWorkflowOptions['onNativeToolDenial']>;
const outcomes = {
  reply_shape: 'visit_native_tool_reply_shape',
  ambiguous_calls: 'visit_native_tool_ambiguous_calls',
  missing_identity: 'visit_native_tool_missing_identity',
  not_available: 'visit_native_tool_not_available',
  arguments_rejected: 'visit_native_tool_arguments_rejected',
  source_denied: 'visit_native_tool_source_denied',
  identity_reused: 'visit_native_tool_identity_reused',
  message_invalid: 'visit_native_tool_message_invalid',
} satisfies Record<Parameters<Observer>[0], string>;

/** Do not register a callback unless the existing process diagnostic opt-in is active. */
export function visitNativeToolDenialObserver(): Observer | undefined {
  try {
    const bridge = readProviderDiagnosticsBridge();
    if (!bridge || !('enabled' in bridge) || bridge.enabled !== true)
      return undefined;
    return outcome => {
      if (Object.hasOwn(outcomes, outcome))
        bridge.report('visit', 'validation', outcomes[outcome]);
    };
  } catch {
    return undefined;
  }
}
