import './src/agent/polyfills';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { markColdOverview } from './src/appEntry/coldOverviewTrace';
import { markProcessDiagnosticBridge } from './src/providers/processDiagnosticWitness';
import { createTypedConversationRoot } from './src/aiFeatures/integration/typedConversationRoot';

/** Referenced only by the dedicated typed release serializer. Its result is
 * returned directly from evaluated signed bundle code to the owning runtime. */
export function initializeTypedApp() {
  const root = createTypedConversationRoot(App);
  AppRegistry.registerComponent(appName, () => {
    markColdOverview('entry', 'owner', 'started');
    markProcessDiagnosticBridge();
    return root.TypedApp;
  });
  return root.capsule;
}
