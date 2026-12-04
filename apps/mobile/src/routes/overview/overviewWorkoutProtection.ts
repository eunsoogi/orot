type ReadWaiter = {
  foreground?: (isActive: boolean) => void;
};

/** Inactive parks an existing local read until the app is active again. */
export function confirmOverviewWorkoutProtection<T extends ReadWaiter>(
  current: (owner: T) => boolean,
  phase: () => string,
  protectedDataAvailable: (owner: T) => Promise<boolean | null>,
) {
  const waitForForeground = (target: T) => {
    if (!current(target)) return Promise.resolve(false);
    if (phase() === 'active') return Promise.resolve(true);
    if (phase() !== 'inactive') return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      target.foreground = resolve;
    });
  };
  return async (target: T) => {
    while (await waitForForeground(target)) {
      if (!current(target)) return false;
      const available = await protectedDataAvailable(target);
      if (!current(target) || available !== true) return false;
      if (phase() === 'active') return true;
    }
    return false;
  };
}
