import { createContext, useContext } from 'react';

/** Routes retain their real data owners while unrelated startup workers wait.
 * This is not OS foreground state; see appForeground.ts for AppState.
 * Production callers without a startup admission owner keep existing behavior. */
export const AppRuntimeActivation = createContext(true);

export function useAppRuntimeActive() {
  return useContext(AppRuntimeActivation);
}
