import { useEffect, useState } from 'react';
import { AppRegistry, NativeModules, Text } from 'react-native';
import App from '../App';
import { name as appName } from '../app.json';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { inheritConversationReadOperation } from '../src/aiFeatures/integration/conversationReadOperation';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';

/** The disposable Simulator keeps production notification ingress, Keychain and
 * navigation. Fail only the owned first-page read and hold Retry's proof so
 * XCTest can observe a real touch reaching the progress state. */
async function prepare(): Promise<AiFeatureServiceDependencies> {
  const mock = NativeModules.OrotAppleModelMock;
  if (!mock)
    throw new Error('Reminder retry requires a Simulator test product.');
  await mock.configure({ status: 'available' });
  const option = createAppleSelectionOption('available');
  const model = { providerId: option.provider.id, modelId: option.modelId };
  await providerSelectionStore.save(model);
  const data = await openAiFeatureLocalData();
  const storage = await data.openConversationArtifactStorage?.();
  if (!storage) throw new Error('Protected fixture storage is unavailable.');
  const owner = await storage.continuousSession(
    model,
    'synthetic-daily-reminder-history',
    '2023-11-15T12:00:00.000Z',
    new AbortController().signal,
  );
  const scoped = {
    ...data,
    openConversationArtifactStorage: async () => ({
      ...storage,
      async readSessionPresentationMany(
        ...args: Parameters<typeof storage.readSessionPresentationMany>
      ) {
        if (args[0] === owner.id && args[1] === owner.version)
          throw new Error('Synthetic protected first-page rejection.');
        return storage.readSessionPresentationMany(...args);
      },
      async validateWarmLease(
        ...args: Parameters<typeof storage.validateWarmLease>
      ) {
        const [, lease, signal] = args;
        if (lease.id !== owner.id || lease.version !== owner.version)
          return storage.validateWarmLease(...args);
        if (signal.aborted) return false;
        return new Promise<boolean>(resolve => {
          signal.addEventListener('abort', () => resolve(false), {
            once: true,
          });
        });
      },
    }),
  };
  inheritConversationReadOperation(data, scoped);
  return { loadLocalData: async () => scoped };
}

function DailyReminderHistoryRetryApp() {
  const [dependencies, setDependencies] =
    useState<AiFeatureServiceDependencies>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    prepare().then(
      value => {
        if (active) setDependencies(value);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  if (dependencies) return <App aiFeatureServiceDependencies={dependencies} />;
  return (
    <Text testID="daily-reminder-history-fixture">
      {failed ? 'failed' : 'preparing'}
    </Text>
  );
}

AppRegistry.registerComponent(appName, () => DailyReminderHistoryRetryApp);
