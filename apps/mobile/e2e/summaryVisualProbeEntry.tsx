import '../src/agent/polyfills';
import 'react-native-get-random-values';
import { useEffect, useState } from 'react';
import { AppRegistry, NativeModules, StyleSheet, View } from 'react-native';
import { name as appName } from '../app.json';
import { AppButton } from '../src/layout/AppButton';
import { AppText } from '../src/layout/AppText';
import { SelectedModelControl } from '../src/layout/SelectedModelControl';
import { ExternalMedicalEvidenceScreen } from '../src/externalMedicalEvidence/ExternalMedicalEvidenceScreen';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { LiteratureSettingsProbe } from './LiteratureSettingsProbe';
import { createNavigationController } from '../src/navigation/navigationController';
import {
  useLiteratureSearchObservation,
  syntheticPublication,
} from './literatureVisualFixtures';

type Route = 'picker' | 'literature' | 'article' | 'settings';
const leaveState = {
  readState: () => ({
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  }),
};
const styles = StyleSheet.create({ picker: { padding: 24, gap: 12 } });
/** Explicit Simulator-only entry: all search content is synthetic. */
function SummaryVisualProbe() {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    // Only model availability is scripted; settings permission remains an explicit UI decision.
    NativeModules.OrotAppleModelMock.configure({ status: 'available' }).then(
      () => {
        if (active) setReady(true);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  // UI tests stop at this label, because the picker never appears after it.
  if (failed)
    return (
      <AppText testID="summary-visual-fixture-state">
        Synthetic literature setup failed
      </AppText>
    );
  if (!ready) return <AppText>합성 화면 준비 중</AppText>;
  return <Routes />;
}

function Routes() {
  const [controller] = useState(() =>
    createNavigationController<Route>('picker'),
  );
  const { count: searchCount, service: literatureService } =
    useLiteratureSearchObservation();
  return (
    <NavigationRouteAdapter controller={controller} leaveState={leaveState}>
      {navigation => {
        const onBack = () => {
          navigation.onBack();
        };
        if (navigation.route.name === 'picker')
          return (
            <View style={styles.picker} testID="summary-visual-picker">
              <AppButton
                title="합성 문헌 화면"
                testID="summary-visual-literature"
                onPress={() => navigation.push('literature')}
              />
              <AppButton
                title="모델 설정"
                testID="summary-visual-settings"
                onPress={() => navigation.push('settings')}
              />
            </View>
          );
        if (navigation.route.name === 'settings')
          return <LiteratureSettingsProbe onBack={onBack} />;
        if (navigation.route.name === 'literature')
          return (
            <ExternalMedicalEvidenceScreen
              navigationRouteKey={navigation.route.key}
              onBack={onBack}
              service={literatureService}
              providerSelection={
                <View>
                  <SelectedModelControl name="합성 문헌 검사" local />
                  <AppText testID="synthetic-literature-search-count">
                    {String(searchCount)}
                  </AppText>
                </View>
              }
              onOpenArticle={() => navigation.push('article')}
            />
          );
        return (
          <View style={styles.picker} testID="synthetic-article-opened">
            <AppText>{syntheticPublication.title}</AppText>
            <AppText>
              합성 문헌 이동 확인이에요. 외부 페이지는 열지 않았어요.
            </AppText>
          </View>
        );
      }}
    </NavigationRouteAdapter>
  );
}

AppRegistry.registerComponent(appName, () => SummaryVisualProbe);
