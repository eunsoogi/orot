import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import App from '../../../App';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { openOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent: require('../../aiFeatures/integration/featureServiceFixtures')
      .consent,
    disclosureSheet: null,
  }),
}));
jest.mock('../../storage/secureDatabase', () => ({
  ...jest.requireActual('../../storage/secureDatabase'),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

function protection() {
  const watchers = new Set<(event: ConversationExecutionEvent) => void>();
  let available = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => available,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  return (next: boolean) => {
    available = next;
    for (const watch of watchers)
      watch({ kind: 'protectedData', available: next });
  };
}

test.each([
  'displayed',
  'legacy-archive',
  'native-denied',
  'exact-projection-rejected',
  'in-period-stock-write',
  'outside-period-stock-write',
] as const)(
  'whole App distinguishes closed saved Summary outcomes after cold remount: %s',
  async reason => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const protect = protection();
    const f = await overviewHealthSummaryFixture();
    const owner = agentMemoryDatabaseFacade(f.database);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(candidate => candidate === owner);
    const appointments = createAppointmentStore();
    const mount = () =>
      render(
        <App
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
          aiFeatureServiceDependencies={f.dependencies}
        />,
      );
    const pending = [];
    try {
      const live = await mount();
      pending.push(live.unmount);
      const create = await screen.findByTestId(
        'overview-artifact-health-summary-create',
      );
      await waitFor(() => expect(create).toBeEnabled());
      await fireEvent.press(create);
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      await pending.pop()!();
      const ids = await f.database.execute(
        "SELECT id, session_id FROM conversation_artifacts WHERE json_type(result_json, '$.healthSummary') IS NOT NULL",
      );
      expect(ids.rows).toHaveLength(1);
      const { id, session_id: sessionId } = ids.rows[0]!;
      if (typeof id !== 'string' || typeof sessionId !== 'string')
        throw new Error('Synthetic saved Summary locator missing');
      const session = await f.database.execute(
        'SELECT version FROM conversation_artifact_sessions WHERE id = ?',
        [sessionId],
      );
      const version = session.rows[0]?.version;
      if (typeof version !== 'number')
        throw new Error('Synthetic lease missing');
      const saved = await f.storage.list();
      expect(saved).toHaveLength(1);
      if (reason === 'legacy-archive') {
        // An older protected archive committed the typed reference directly,
        // before request and completion checkpoints were persisted.
        const legacyId = 'synthetic-legacy-summary';
        await f.database.execute(
          `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
           SELECT ?, session_id, created_at, json_set(result_json, '$.id', ?)
           FROM conversation_artifacts WHERE id = ?`,
          [legacyId, legacyId, id],
        );
        await f.database.execute(
          'DELETE FROM conversation_artifacts WHERE id = ?',
          [id],
        );
        const read = await openOverviewHealthSummaryStorage();
        expect(await read.newestSummaryId?.({ id: sessionId, version })).toBe(
          legacyId,
        );
      }
      if (reason === 'exact-projection-rejected') {
        // Reproduce the shape a legacy-period quarantine can retain: the exact
        // conversation linkage survives, but the backing Summary is not eligible.
        await f.database.execute(
          "UPDATE summary_period_policy SET status = 'quarantined' WHERE summary_id = ?",
          [saved[0]!.id],
        );
        const read = await openOverviewHealthSummaryStorage();
        expect(await read.newestSummaryId?.({ id: sessionId, version })).toBe(
          id,
        );
        const [row] = await read.readSessionPresentationMany(
          sessionId,
          version,
          [id],
        );
        expect(row?.id).toBe(id);
        expect(row?.status === 'complete' && row.healthSummary).toBeUndefined();
      }
      if (
        reason === 'in-period-stock-write' ||
        reason === 'outside-period-stock-write'
      ) {
        const withinCapturedPeriod = reason === 'in-period-stock-write';
        const date = withinCapturedPeriod
          ? '2026-10-02T00:00:00Z'
          : '2026-09-30T00:00:00Z';
        await f.repository.put('health_observation', {
          ...f.inside,
          id: 'synthetic-later-observation',
          effectiveAt: date,
          recordedAt: date,
          ingestedAt: f.inside.ingestedAt,
        });
        const invalid = await f.database.execute(
          'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
          [saved[0]!.id],
        );
        expect(invalid.rows).toHaveLength(withinCapturedPeriod ? 1 : 0);
        const read = await openOverviewHealthSummaryStorage();
        expect(await read.newestSummaryId?.({ id: sessionId, version })).toBe(
          id,
        );
        const [row] = await read.readSessionPresentationMany(
          sessionId,
          version,
          [id],
        );
        expect(row?.id).toBe(id);
        if (row?.status !== 'complete')
          throw new Error('Synthetic row is not complete');
        const projected = row.healthSummary?.analysis.savedSummary;
        expect(
          projected?.status === 'saved' && projected.sourceChanged === true,
        ).toBe(withinCapturedPeriod);
        expect(row?.healthSummary?.analysis.savedSummary).toEqual(
          expect.objectContaining({
            status: 'saved',
            ...(withinCapturedPeriod ? { sourceChanged: true } : {}),
          }),
        );
      }
      if (reason === 'native-denied') protect(false);
      const cold = await mount();
      pending.push(cold.unmount);
      const summary = within(
        screen.getByTestId('overview-artifact-health-summary'),
      );
      if (
        reason === 'native-denied' ||
        reason === 'exact-projection-rejected'
      ) {
        expect(
          await summary.findByText('결과를 준비하지 못했어요.'),
        ).toBeVisible();
        expect(screen.queryByTestId('health-summary-card')).toBeNull();
      } else {
        expect(await summary.findByTestId('health-summary-card')).toBeVisible();
        // Only the exact synthesized body can satisfy a cold archive read.
        expect(
          await summary.findByText(f.saved.analysis.hypotheses[0]!.summary),
        ).toBeVisible();
        expect(
          summary.queryByText(
            '요약에 사용한 기록이 바뀌었어요. 새 요약을 만들어 확인해 주세요.',
          ),
        ).toBeNull();
      }
      if (reason === 'native-denied') {
        // Retry requires a fresh positive native event, never a silent second generation.
        const probe = conversationExecutionNative()?.protectedDataAvailable;
        expect(await probe?.()).toBe(false);
        await act(async () => protect(true));
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      }
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      if (reason === 'in-period-stock-write') {
        await act(async () => protect(false));
        expect(screen.queryByTestId('health-summary-card')).toBeNull();
        await act(async () => protect(true));
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
        const actionId = 'overview-artifact-health-summary-create';
        // Lock retires the prior card and its callbacks. Query the newly
        // mounted action only after it has exact current send admission.
        await waitFor(() => expect(screen.getByTestId(actionId)).toBeEnabled());
        const regenerate = screen.getByTestId(actionId);
        expect(f.synthesize).toHaveBeenCalledTimes(1);
        await fireEvent.press(regenerate);
        await waitFor(() => expect(f.synthesize).toHaveBeenCalledTimes(2));
      }
    } finally {
      for (const dispose of pending) await dispose();
      AppState.currentState = phase;
      f.close();
    }
  },
);
