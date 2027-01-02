/**
 * @format
 */

import './src/appEntry/javaScriptStart';
import './src/agent/polyfills';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { markColdOverview } from './src/appEntry/coldOverviewTrace';
import { markProcessDiagnosticBridge } from './src/providers/processDiagnosticWitness';

AppRegistry.registerComponent(appName, () => {
  markColdOverview('entry', 'owner', 'started');
  markProcessDiagnosticBridge();
  return App;
});
