import { checkPushedAnalysis } from './testSupport/checkPushedAnalysis';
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
import { overviewAppHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { openOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';

import {
  quarantineOverviewHealthSummary,
  seedLegacyOverviewHealthSummary,
} from './testSupport/overviewHealthSummaryArchiveFixtures';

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
  'pushed analysis',
  'displayed',
  'legacy-archive',
  'native-denied',
  'exact-projection-rejected',
  'in-period-stock-write',
  'outside-period-stock-write',
] as const)(
  'whole App shows the owned Summary during generation and on cold remount: %s',
  async reason => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const protect = protection();
    const f = await overviewAppHealthSummaryFixture();
    const body = f.saved.analysis.hypotheses[0]!.summary;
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
      if (reason === 'pushed analysis')
        return await checkPushedAnalysis('health-summary', f.synthesize, body);
      await fireEvent.press(
        await screen.findByTestId('overview-open-analysis-health-summary'),
      );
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
      if (reason === 'legacy-archive')
        await seedLegacyOverviewHealthSummary(
          f.database,
          id,
          sessionId,
          version,
        );
      if (reason === 'exact-projection-rejected')
        await quarantineOverviewHealthSummary(f.database, saved[0]!.id, {
          id,
          sessionId,
          version,
        });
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
        // A Summary was valid when it was saved. A later reading inside or
        // outside its period neither invalidates it nor labels it changed.
        const invalid = await f.database.execute(
          'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
          [saved[0]!.id],
        );
        expect(invalid.rows).toHaveLength(0);
        const read = await openOverviewHealthSummaryStorage();
        expect(
          (await read.newestSummary?.({ id: sessionId, version }))?.id,
        ).toBe(id);
        const [row] = await read.readSessionPresentationMany(
          sessionId,
          version,
          [id],
        );
        expect(row?.id).toBe(id);
        if (row?.status !== 'complete')
          throw new Error('Synthetic row is not complete');
        expect(row.healthSummary?.analysis.savedSummary).toEqual(
          expect.objectContaining({ status: 'saved' }),
        );
        expect(
          row.healthSummary?.analysis.savedSummary?.status === 'saved' &&
            row.healthSummary.analysis.savedSummary.sourceChanged === true,
        ).toBe(false);
      }
      if (reason === 'native-denied') protect(false);
      const cold = await mount();
      pending.push(cold.unmount);
      await fireEvent.press(
        await screen.findByTestId('overview-open-analysis-health-summary'),
      );
      const summary = within(
        screen.getByTestId('overview-artifact-health-summary'),
      );
      if (reason === 'exact-projection-rejected') {
        expect(
          await summary.findByText(/저장한 원본이나 연결을 확인할 수 없어요/),
        ).toBeVisible();
        expect(
          summary.queryByRole('button', { name: '다시 불러오기' }),
        ).toBeNull();
        expect(screen.queryByTestId('health-summary-card')).toBeNull();
      } else {
        expect(await summary.findByTestId('health-summary-card')).toBeVisible();
        // Only the exact synthesized body can satisfy a cold archive read.
        expect(await summary.findByText(body)).toBeVisible();
        expect(
          summary.queryByText(
            '요약에 사용한 기록이 바뀌었어요. 새 요약을 만들어 확인해 주세요.',
          ),
        ).toBeNull();
      }
      if (reason === 'native-denied') {
        // The body is already available while the bridge still reports locked.
        const probe = conversationExecutionNative()?.protectedDataAvailable;
        expect(await probe?.()).toBe(false);
        await act(async () => protect(true));
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      }
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      if (reason === 'in-period-stock-write') {
        await act(async () => protect(false));
        expect(screen.getByTestId('health-summary-card')).toBeVisible();
        await act(async () => protect(true));
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
        const actionId = 'overview-artifact-health-summary-create';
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
