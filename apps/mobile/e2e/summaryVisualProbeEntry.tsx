import '../src/agent/polyfills';
import 'react-native-get-random-values';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppRegistry, NativeModules, StyleSheet, View } from 'react-native';
import { name as appName } from '../app.json';
import { AppButton } from '../src/layout/AppButton';
import { AppText } from '../src/layout/AppText';
import { SelectedModelControl } from '../src/layout/SelectedModelControl';
import { ConversationSummaryHistory } from '../src/diseaseHypotheses/ConversationSummaryHistory';
import { EvidenceSourceDetailScreen } from '../src/aiFeatures/integration/EvidenceSourceDetailScreen';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SymptomSummaryHistory } from '../src/diseaseHypotheses/savedSummaries';
import { ExternalMedicalEvidenceScreen } from '../src/externalMedicalEvidence/ExternalMedicalEvidenceScreen';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { LiteratureSettingsProbe } from './LiteratureSettingsProbe';
import { createNavigationController } from '../src/navigation/navigationController';
import { openSyntheticSummaryFixture } from './summaryVisualFixtures';
import {
  useLiteratureSearchObservation,
  syntheticPublication,
} from './literatureVisualFixtures';

type Services = Awaited<ReturnType<typeof openSyntheticSummaryFixture>>;
type Route =
  'picker' | 'history' | 'literature' | 'article' | 'evidence' | 'settings';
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
/** Explicit Simulator-only entry: durable summary storage is real; all result and search content is synthetic. */
function SummaryVisualProbe() {
  const [services, setServices] = useState<Services>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      openSyntheticSummaryFixture(),
      // Only model availability is scripted; settings permission remains an explicit UI decision.
      NativeModules.OrotAppleModelMock.configure({ status: 'available' }),
    ]).then(
      ([value]) => {
        if (active) setServices(value);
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
        Synthetic summary setup failed
      </AppText>
    );
  if (!services) return <AppText>합성 저장소 준비 중</AppText>;
  return <Routes services={services} />;
}

function Routes({ services }: { services: Services }) {
  const [controller] = useState(() =>
    createNavigationController<Route>('picker'),
  );
  const [saveStatus, setSaveStatus] = useState<'saved' | 'failed'>();
  const [reference, setReference] = useState<EvidenceReference>();
  const { count: searchCount, service: literatureService } =
    useLiteratureSearchObservation();
  const failNextList = useRef(false);
  const history = useMemo<SymptomSummaryHistory>(
    () => ({
      list: before => {
        if (failNextList.current) {
          failNextList.current = false;
          return Promise.reject(new Error('Synthetic local read failure'));
        }
        return services.history.list(before);
      },
      read: id => services.history.read(id),
    }),
    [services],
  );
  return (
    <NavigationRouteAdapter controller={controller} leaveState={leaveState}>
      {navigation => {
        const onBack = () => {
          navigation.onBack();
        };
        if (navigation.route.name === 'evidence' && reference)
          return (
            <EvidenceSourceDetailScreen
              navigationRouteKey={navigation.route.key}
              reference={reference}
              readSource={services.readSource}
              onBack={onBack}
            />
          );
        if (navigation.route.name === 'picker')
          return (
            <View style={styles.picker} testID="summary-visual-picker">
              <AppButton
                title="합성 요약 저장"
                testID="summary-visual-save"
                onPress={() => {
                  setSaveStatus(undefined);
                  services.save().then(
                    () => setSaveStatus('saved'),
                    () => setSaveStatus('failed'),
                  );
                }}
              />
              {saveStatus === 'saved' ? (
                <AppText testID="summary-visual-save-saved">
                  합성 요약을 저장했어요.
                </AppText>
              ) : null}
              {saveStatus === 'failed' ? (
                <AppText testID="summary-visual-fixture-state">
                  Synthetic summary save failed
                </AppText>
              ) : null}
              <AppButton
                title="저장된 합성 요약"
                testID="summary-visual-open"
                onPress={() => navigation.push('history')}
              />
              <AppButton
                title="합성 요약 조회 오류"
                testID="summary-visual-read-failure"
                onPress={() => {
                  failNextList.current = true;
                  navigation.push('history');
                }}
              />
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
        if (navigation.route.name === 'article')
          return (
            <View style={styles.picker} testID="synthetic-article-opened">
              <AppText>{syntheticPublication.title}</AppText>
              <AppText>
                합성 문헌 이동 확인이에요. 외부 페이지는 열지 않았어요.
              </AppText>
            </View>
          );
        return (
          <ConversationSummaryHistory
            navigationRouteKey={navigation.route.key}
            history={history}
            onOpenSource={value => {
              setReference(value);
              navigation.push('evidence');
            }}
          />
        );
      }}
    </NavigationRouteAdapter>
  );
}

AppRegistry.registerComponent(appName, () => SummaryVisualProbe);
