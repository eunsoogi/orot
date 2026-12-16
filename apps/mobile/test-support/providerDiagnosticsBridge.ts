import { installNativeModule } from './installNativeModule';

type Report = (feature: string, stage: string, outcome: string) => void;

/** Jest stand-in for the optional native diagnostics bridge that
 * `src/providers/diagnostics.ts` reads. It enables the legacy opt-in and
 * forwards the closed tokens to the test; the returned function restores the
 * previous bridge, including its absence. */
export function installProviderDiagnosticsBridge(
  report: Report,
  reportPromptCache?: (read: number | null, creation: number | null) => void,
): () => void {
  return installNativeModule('OrotProviderDiagnostics', {
    enabled: true,
    report,
    reportPromptCache,
  });
}
