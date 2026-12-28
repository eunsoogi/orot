import type { VoicePhase } from './voiceTurn';

export type SystemCallEndReason = 'system_end_action';

/** Only the explicit, uncontradicted native receipt can describe an End action. */
export function systemCallEndReason(
  event: Record<string, unknown>,
): SystemCallEndReason | undefined {
  return event.reason === 'system_end_action' &&
    (event.routeChanged === undefined || event.routeChanged === false)
    ? event.reason
    : undefined;
}

/** Native activation is an owned lease, not a general background exemption. */
export const systemCallLease =
  (call: {
    owns(id: string): boolean;
    phase(): VoicePhase;
    changed(active: boolean): void;
  }) =>
  (id: string, active: boolean) => {
    const over = ['cleaning', 'stopped', 'error'].includes(call.phase());
    if (call.owns(id) && !(active && over)) call.changed(active);
  };
