import type { VoicePhase } from './voiceTurn';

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
