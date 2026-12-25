import '../../../../test-support/mocks/conversationExecution';
import { AppState } from 'react-native';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { writeEarlierHealthMaterial } from '../../../healthEvidence/healthContext/testSupport/earlierHealthMaterial';
import { installProtection } from '../../../routes/overview/testSupport/overviewPossibilityFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  coldPossibilityIdentity as identity,
  prepareColdPossibilityReceipt,
} from '../testSupport/coldPossibilityReceiptFixture';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { coldStagedHealthPromptWitness } from '../coldStagedHealthPromptWitness';
import { requireCurrentHealthMaterial } from '../currentHealthMaterial';
import { validateColdObservationPolicy } from '../coldObservationPolicy';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { materialValues } from '../materialValues';
import { resumeColdRagConversation } from '../resumeColdRagConversation';

const scope = {
  kind: 'health_context_period' as const,
  version: 1 as const,
  topic: 'measurements' as const,
  window,
};

test.each(['earlier', 'current'] as const)(
  'an analysis continues after an update only with the material it started with (%s)',
  form =>
    withReopenableDatabase(async connection => {
      await createRecordRepository(connection.database).put(
        'health_observation',
        healthObservation('inside', 'heart_rate', '2026-10-01T01:00:00Z'),
      );
      const phase = AppState.currentState;
      AppState.currentState = 'active';
      installProtection();
      const update = form === 'earlier' ? writeEarlierHealthMaterial() : null;
      try {
        let read = createHealthContextReader(connection.database);
        const { f, generate } = await prepareColdPossibilityReceipt({
          database: connection.database,
          report: await read(window, ['measurements']),
          currentReader: () => read,
          mode: 'validated shortcut',
        });
        // The app is updated and starts again. No record changed.
        update?.();
        connection.reopen();
        read = createHealthContextReader(connection.database);
        f.authorize.mockClear();
        f.authorize.mockResolvedValue('authorized');
        const saved = jest.fn();
        const resumed = resumeColdRagConversation({
          database: connection.database,
          identity,
          dependencies: f.dependencies,
          signal: new AbortController().signal,
          observer: {
            retentionRequestId: identity.requestId,
            retentionSession: {
              id: identity.sessionId,
              version: identity.sessionVersion,
            },
            onWorkflowPauseController: () => {},
            onRetentionCandidate: saved,
          },
        });
        if (form === 'current') {
          await expect(resumed).resolves.toMatchObject({
            status: 'completed',
            outcome: { status: 'answer' },
          });
          expect(generate).toHaveBeenCalledTimes(1);
          expect(saved).toHaveBeenCalledTimes(1);
          return;
        }
        await expect(resumed).rejects.toThrow('earlier form');
        expect(f.authorize).not.toHaveBeenCalled();
        expect(generate).not.toHaveBeenCalled();
        expect(saved).not.toHaveBeenCalled();
        expect(
          await createConversationArtifactStorage(connection.database).read(
            identity.requestId,
          ),
        ).toBeNull();
      } finally {
        update?.();
        AppState.currentState = phase;
      }
    }),
);

test('both continuation checks refuse the earlier form and accept the current one', () =>
  withReopenableDatabase(async ({ database }) => {
    await createRecordRepository(database).put(
      'health_observation',
      healthObservation('inside', 'heart_rate', '2026-10-01T01:00:00Z'),
    );
    const read = createHealthContextReader(database);
    const report = await read(window, ['measurements']);
    const registry = new LocalEvidenceReferenceRegistry();
    const item = (
      numeric?: Parameters<typeof registerHealthContextEvidence>[0]['numeric'],
    ) =>
      registerHealthContextEvidence({ registry, read, report, scope, numeric });
    const document = {
      sourceKind: 'health_context_period' as const,
      scope,
      report,
    };
    const checks = [
      requireCurrentHealthMaterial,
      coldStagedHealthPromptWitness(registry).recover,
    ];
    const update = writeEarlierHealthMaterial();
    const earlier = item();
    update();
    const current = item();
    for (const check of checks) {
      expect(() => check(earlier, document)).toThrow();
      expect(() => check(current, document)).not.toThrow();
    }
    // Before the material had the words of the app, it held the stored values.
    const stored = { ...current, content: materialValues(current.content) };
    expect(stored.content).toContain('"heart_rate"');
    for (const check of checks) expect(() => check(stored, document)).toThrow();
    const continueWith = (evidence: typeof current) =>
      validateColdObservationPolicy(
        [evidence],
        registry,
        new AbortController().signal,
      );
    await expect(continueWith(stored)).rejects.toThrow('earlier form');
    await expect(continueWith(current)).resolves.toBeUndefined();
    // A requested calculation is no other form of the material.
    const calculated = item({
      threshold: {
        concept: 'heart_rate',
        unit: 'count/min',
        operator: 'gt',
        value: 60,
      },
    });
    expect(calculated.content).toContain('thresholdDays');
    expect(() =>
      requireCurrentHealthMaterial(calculated, document),
    ).not.toThrow();
    // A link to a saved period has no material that could differ.
    expect(() =>
      requireCurrentHealthMaterial(
        {
          ...current,
          content: 'health_context: {"topic":"measurements","period":{}}',
        },
        document,
      ),
    ).not.toThrow();
  }));
