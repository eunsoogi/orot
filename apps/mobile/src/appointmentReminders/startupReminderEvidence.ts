type Disposition = 'settled' | 'unavailable';

export function createStartupReminderEvidence(
  report: (result: Disposition) => void,
  canReport: () => boolean,
) {
  const seen = new Map<'appointment' | 'daily' | 'restore', Disposition>();
  return {
    record(source: 'appointment' | 'daily' | 'restore', result: Disposition) {
      if (!canReport()) return;
      seen.set(source, result);
      if ([...seen.values()].includes('unavailable')) report('unavailable');
      else if (seen.size === 3) report('settled');
    },
    reset() {
      seen.clear();
    },
  };
}
