import { useState } from 'react';

/** Observe the exact stock operation, including local admission and durable
 * request settlement. A late finish cannot clear another owner's spinner. */
export function useOverviewWidgetActionProgress(owner: number | undefined) {
  const [active, setActive] = useState<{
    owner: number;
    token: symbol;
  }>();
  return {
    busy: active !== undefined && active.owner === owner,
    observe(startedOwner: number, operation: Promise<unknown>) {
      const token = Symbol();
      setActive({ owner: startedOwner, token });
      const settle = () =>
        setActive(current => (current?.token === token ? undefined : current));
      operation.then(settle, settle);
    },
  };
}
