import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { optionalSettingsManagerModule } from '../native/settingsManagerModule';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { recordingExportService } from '../recording/recordingExportService';
import { RecordingSelectionProvider } from '../recording/RecordingSelectionContext';
import { RecordingReviewRoute } from '../routes/RecordingReviewRoute';
import { SavedRecordingsRoute } from '../routes/SavedRecordingsRoute';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import {
  createNavigationController,
  NavigationRouteAdapter,
} from '../navigation';
import { appContentLayoutOwner } from '../navigation/appContentLayoutPolicy';
import { openLocalStorage } from '../storage/secureDatabase';
import {
  seedSyntheticEncounter,
  syntheticEncounterModel,
} from '../agent/encounter/syntheticFixture';
import { createEncounterReviewService } from './service';
import { prepareStoredReflowCandidates } from './nativeFixture';
import {
  createNativeReviewDiagnostics,
  readNativeReviewReport,
} from './nativeDiagnostics';
function settings() {
  const manager = optionalSettingsManagerModule();
  return manager?.settings ?? manager?.getConstants?.().settings ?? {};
}

/** Native UI tests mount the production route policy and consent sheet; only the external model is scripted.
 * A caller-owned UUID is reused across real app launches, never generated silently on restore.
 */
export function NativeReviewProbe() {
  return (
    <SafeAreaProvider>
      <RecordingSelectionProvider>
        <ProbeRoute />
      </RecordingSelectionProvider>
    </SafeAreaProvider>
  );
}
function ProbeRoute() {
  const [navigation] = useState(() =>
    createNavigationController<AppNavigationRoute>('saved-recordings'),
  );
  const [toolsVisible, setToolsVisible] = useState(true);
  const [ready, setReady] = useState(false);
  const [report, setReport] = useState('loading');
  const [failure, setFailure] = useState(false);
  const [sharedText, setSharedText] = useState('');
  const readbackSequence = useRef(0);
  const configured = useMemo(settings, []);
  const sourceId = String(configured.OROT_REVIEW_FIXTURE ?? '') + ':ui-review';
  const mode = configured.OROT_REVIEW_MODE;
  const observeExport = configured.OROT_TEST_REVIEW_EXPORT === 'YES';
  useEffect(() => {
    if (!observeExport) return;
    const original = recordingExportService.shareTranscript;
    // Observe only synthetic fixture text; the original native share still presents UIKit.
    const observed: typeof original = async text => {
      setSharedText(text);
      return original(text);
    };
    recordingExportService.shareTranscript = observed;
    return () => {
      if (recordingExportService.shareTranscript === observed)
        recordingExportService.shareTranscript = original;
    };
  }, [observeExport]);
  const reflow = configured.OROT_TEST_REVIEW_REFLOW === 'YES';
  const synthetic = useMemo(
    () => syntheticEncounterModel(sourceId, mode !== 'restore'),
    [sourceId, mode],
  );
  const service = useMemo(
    () =>
      createEncounterReviewService(
        async () => ({
          status: 'ready',
          selection: {
            providerId: synthetic.model.provider.id,
            modelId: 'synthetic',
          },
          option: {
            provider: synthetic.model.provider,
            modelId: 'synthetic',
            displayName: 'Synthetic',
            privacyBoundary:
              mode === 'remote' ? 'selected-context-remote' : 'on-device',
            availability: { status: 'available' },
          },
          provider: synthetic.model.provider,
          modelId: 'synthetic',
          recipient:
            mode === 'remote' ? 'Synthetic test recipient' : 'on-device',
          remoteProcessing: mode === 'remote',
        }),
        createNativeReviewDiagnostics(sourceId, synthetic.calls),
      ),
    [synthetic, mode, sourceId],
  );
  useEffect(() => {
    const setup = new AbortController();
    (async () => {
      if (!/^test-persistence-[a-f0-9-]{36}:ui-review$/i.test(sourceId))
        throw new Error('Owned UI fixture required.');
      const repository = await openLocalStorage();
      let source = await repository.get('source_record', sourceId);
      if (!source && mode === 'restore')
        throw new Error('Restore cannot seed a missing source.');
      if (!source) {
        await seedSyntheticEncounter(
          repository,
          sourceId,
          new Date().toISOString(),
        );
        source = await repository.get('source_record', sourceId);
      }
      if (source?.sourceKind !== 'audio_recording')
        throw new Error('Recording fixture missing.');
      if (mode === 'seed' && (observeExport || reflow))
        await repository.put('source_record', {
          ...source,
          title: '합성 저장 녹음 제목',
        });
      if (mode === 'seed' && reflow)
        await prepareStoredReflowCandidates(
          service,
          sourceId,
          synthetic.model.consent,
          setup.signal,
        );
      if (!setup.signal.aborted) setReady(true);
    })().catch(() => {
      if (!setup.signal.aborted) setFailure(true);
    });
    return () => setup.abort();
  }, [sourceId, mode, observeExport, reflow, service, synthetic]);
  async function readback() {
    const sequence = ++readbackSequence.current;
    setReport(
      JSON.stringify({
        readback: sequence,
        ...(await readNativeReviewReport(
          sourceId,
          synthetic.calls,
          service.diagnostics,
        )),
      }),
    );
  }
  async function cleanup() {
    const repository = await openLocalStorage();
    await repository.sourceRecords.delete(sourceId);
    const restored = await service.restore(
      sourceId,
      new AbortController().signal,
    );
    const records = (await repository.list('health_observation')).filter(
      record => record.provenance.sourceRecordIds.includes(sourceId),
    );
    if (restored.status !== 'unavailable' || records.length) {
      setReport('cleanup-failed');
      return;
    }
    setReport('cleaned');
    setReady(false);
  }
  async function removeSource() {
    await (await openLocalStorage()).sourceRecords.delete(sourceId);
    setReport('removed');
  }
  return (
    <View style={styles.fill}>
      {/* Diagnostics must not offset the window-relative keyboard layout of the real route. */}
      <Modal
        visible={toolsVisible}
        onRequestClose={() => setToolsVisible(false)}
      >
        <SafeAreaView style={styles.fill}>
          <ScrollView>
            <AppText testID="encounter-probe-ready">
              {failure ? 'failed' : ready ? 'ready' : 'loading'}
            </AppText>
            <AppText numberOfLines={1} testID="encounter-probe-report">
              {report}
            </AppText>
            {observeExport ? (
              <AppText testID="encounter-probe-shared-text">
                {sharedText}
              </AppText>
            ) : null}
            <AppButton
              title="검증 읽기"
              testID="encounter-probe-readback"
              onPress={readback}
            />
            <AppButton
              title="테스트 자료 정리"
              testID="encounter-probe-cleanup"
              onPress={cleanup}
            />
            <AppButton
              title="다른 화면의 녹음 삭제 재현"
              testID="encounter-probe-remove-source"
              onPress={removeSource}
            />
            <AppButton
              title="검증 도구 닫기"
              testID="encounter-probe-close"
              onPress={() => setToolsVisible(false)}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
      {ready ? (
        <NavigationRouteAdapter
          controller={navigation}
          contentLayoutOwner={appContentLayoutOwner}
          contentSafeAreaHandledByChild
        >
          {actions => (
            <>
              {/* The fixture toolbar occupies route content, never overlays native navigation or the keyboard dock. */}
              <AppButton
                title="검증 도구"
                testID="encounter-probe-tools"
                onPress={() => setToolsVisible(true)}
              />
              {actions.route.name === 'saved-recordings' ? (
                <SavedRecordingsRoute actions={actions} />
              ) : actions.route.name === 'recording-review' ? (
                <RecordingReviewRoute reviewService={service} />
              ) : null}
            </>
          )}
        </NavigationRouteAdapter>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
