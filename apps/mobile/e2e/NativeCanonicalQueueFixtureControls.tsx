import { useEffect, useRef, useState } from 'react';
import { Button, NativeModules, StyleSheet, Text, View } from 'react-native';
import type { createCanonicalSettingsConsentFixture } from './settingsConsentCanonicalHealthFixture';
import {
  runCanonicalSettingsQueueProbe,
  composedCanonicalScenarios,
  headlessCanonicalScenarios,
  runComposedCanonicalOpenProbe,
  type CanonicalQueueScenario,
  type ComposedCanonicalScenario,
} from './settingsConsentCanonicalQueueProbe';

export type CanonicalQueueFixture = {
  identifier: string;
  coordinator: ReturnType<typeof createCanonicalSettingsConsentFixture>;
  owner: () => boolean;
};

/** Explicit separate synthetic controls; this never starts normal voice or an external model. */
export function NativeCanonicalQueueFixtureControls({
  fixture,
}: {
  fixture: CanonicalQueueFixture;
}) {
  const [status, setStatus] = useState('ready');
  const [invocations, setInvocations] = useState(0);
  const [completed, setCompleted] = useState(0);
  const [composed, setComposed] = useState('ready');
  const review = useRef<((approved: boolean) => void) | undefined>(undefined);
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      running.current?.abort();
      review.current?.(false);
    },
    [],
  );
  const openComposed = async (scenario: ComposedCanonicalScenario) => {
    if (running.current || !fixture.owner()) return;
    const controller = new AbortController();
    running.current = controller;
    const owner = () => fixture.owner() && running.current === controller;
    setComposed('running');
    let dispatched = false;
    try {
      const ok = await fixture.coordinator.invoke(
        {
          signal: controller.signal,
          owner,
          unlocked: async () =>
            (await NativeModules.ConversationExecutionModule?.protectedDataAvailable?.()) ===
            true,
        },
        () => {
          dispatched = true;
          return runComposedCanonicalOpenProbe(fixture.identifier, scenario);
        },
      );
      // A native failure cannot stand in for rejection before the bridge call.
      if (owner())
        setComposed(
          ok
            ? scenario + '-passed'
            : dispatched
              ? 'failed'
              : scenario + '-blocked',
        );
    } catch {
      if (owner()) setComposed('failed');
    } finally {
      if (running.current === controller) running.current = undefined;
    }
  };
  const execute = async (scenario?: CanonicalQueueScenario) => {
    if (running.current || !fixture.owner()) return;
    const controller = new AbortController();
    running.current = controller;
    const request = {
      signal: controller.signal,
      owner: () => fixture.owner() && running.current === controller,
      unlocked: async () =>
        (await NativeModules.ConversationExecutionModule?.protectedDataAvailable?.()) ===
        true,
    };
    try {
      const ok = scenario
        ? await fixture.coordinator.invoke(request, () => {
            // Count only real calls across the test-only native boundary.
            setInvocations(count => count + 1);
            return runCanonicalSettingsQueueProbe(fixture.identifier, scenario);
          })
        : await fixture.coordinator.approve({
            ...request,
            confirm: () =>
              new Promise<boolean>(resolve => {
                review.current = resolve;
                setStatus('review');
              }),
          });
      if (request.owner())
        setStatus(
          ok
            ? scenario
              ? 'queue-' + scenario + '-passed'
              : 'approved'
            : 'rejected',
        );
    } catch {
      if (request.owner()) setStatus('rejected');
    } finally {
      if (request.owner() && !controller.signal.aborted)
        setCompleted(count => count + 1);
      if (running.current === controller) running.current = undefined;
      review.current = undefined;
    }
  };
  return (
    <View>
      <Text testID="settings-canonical-open-status">{composed}</Text>
      {composedCanonicalScenarios.map(scenario => (
        <Button
          key={scenario}
          testID={'settings-canonical-' + scenario}
          title={scenario}
          onPress={() => {
            openComposed(scenario);
          }}
        />
      ))}
      <View style={styles.headlessActions}>
        {headlessCanonicalScenarios.map(scenario => (
          <Button
            key={scenario}
            testID={'settings-canonical-' + scenario}
            title={scenario.replace('open-headless-', '')}
            onPress={() => {
              openComposed(scenario);
            }}
          />
        ))}
      </View>
      <Text testID="settings-canonical-queue-status">{status}</Text>
      <Text testID="settings-canonical-queue-invocations">{invocations}</Text>
      <Text testID="settings-canonical-queue-completed">{completed}</Text>
      <Button
        testID="settings-canonical-queue-review"
        title="Review synthetic health tool"
        onPress={() => {
          execute();
        }}
      />
      {status === 'review' ? (
        <>
          <Button
            testID="settings-canonical-queue-approve"
            title="Approve synthetic health tool"
            onPress={() => review.current?.(true)}
          />
          <Button
            testID="settings-canonical-queue-deny-review"
            title="Deny synthetic health tool"
            onPress={() => review.current?.(false)}
          />
        </>
      ) : null}
      {(['allow', 'deny', 'replace'] as const).map(scenario => (
        <Button
          key={scenario}
          testID={'settings-canonical-queue-' + scenario}
          title={'Run synthetic ' + scenario}
          onPress={() => {
            execute(scenario);
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  headlessActions: { flexDirection: 'row' },
});
