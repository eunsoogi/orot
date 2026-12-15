import { NativeModules } from 'react-native';

type Report = (feature: string, stage: string, outcome: string) => void;

/** Jest stand-in for the optional native diagnostics bridge that
 * `src/providers/diagnostics.ts` reads. It enables the legacy opt-in and
 * forwards the closed tokens to the test; the returned function restores the
 * previous bridge, including its absence. */
export function installProviderDiagnosticsBridge(report: Report): () => void {
  const modules = NativeModules as Record<string, unknown>;
  const had = Object.prototype.hasOwnProperty.call(
    modules,
    'OrotProviderDiagnostics',
  );
  const previous = modules.OrotProviderDiagnostics;
  modules.OrotProviderDiagnostics = { enabled: true, report };
  return () => {
    if (had) modules.OrotProviderDiagnostics = previous;
    else Reflect.deleteProperty(modules, 'OrotProviderDiagnostics');
  };
}
