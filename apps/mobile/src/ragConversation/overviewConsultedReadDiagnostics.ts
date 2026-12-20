import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { readProviderDiagnosticsBridge } from '../providers/diagnostics';

type Settings = Pick<MultiAgentWorkflowOptions, 'onNativeToolDenial'>;
type Code = Parameters<NonNullable<Settings['onNativeToolDenial']>>[0];
const outcomes = {
  reply_shape: 'disease_read_reply_shape',
  ambiguous_calls: 'disease_read_ambiguous_calls',
  missing_identity: 'disease_read_missing_identity',
  not_available: 'disease_read_not_available',
  arguments_rejected: 'disease_read_arguments_rejected',
  source_denied: 'disease_read_source_denied',
  identity_reused: 'disease_read_identity_reused',
  message_invalid: 'disease_read_message_invalid',
} satisfies Record<Code, string>;

/** Only opt-in closed rejection categories leave the native read boundary.
 * Do not pass SDK arguments, private dates, names, or identities into logs. */
export function overviewConsultedReadDenialObserver({
  onNativeToolDenial,
}: Settings): Settings['onNativeToolDenial'] {
  const bridge = readProviderDiagnosticsBridge();
  if (!bridge) return onNativeToolDenial;
  return code => {
    try {
      if (Object.hasOwn(outcomes, code))
        bridge.report('disease', 'validation', outcomes[code]);
    } finally {
      onNativeToolDenial?.(code);
    }
  };
}
