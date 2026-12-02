import { createContext, useContext } from 'react';

/** Routes retain their real data owners while unrelated startup workers wait.
 * Production callers without a startup admission owner keep existing behavior. */
export const AppRuntimeActivation = createContext(true);

export function useAppRuntimeActive() {
  return useContext(AppRuntimeActivation);
}
