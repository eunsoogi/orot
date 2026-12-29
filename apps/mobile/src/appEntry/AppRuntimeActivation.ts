import { createContext, useContext } from 'react';

/** Routes retain their real data owners while unrelated startup workers wait.
 * This is not OS foreground state; see appForeground.ts for AppState.
 * Production callers without a startup admission owner keep existing behavior. */
export const AppRuntimeActivation = createContext(true);

export function useAppRuntimeActive() {
  return useContext(AppRuntimeActivation);
}

/** Whether the startup splash or its recovery notice covers the mounted scene.
 * Presentation timing only: unlike `AppRuntimeActivation`, it also ends when
 * the splash ceiling shows a scene whose reads have not settled. */
export const StartupSceneCovered = createContext(false);
