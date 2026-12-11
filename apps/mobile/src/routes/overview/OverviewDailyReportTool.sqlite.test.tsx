import { createDailyReportIdentity } from '@orot/domain';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { captureConversationSources } from '../../aiFeatures/integration/captureConversationSources';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { captureOverviewDailyReportProtection } from '../../ragConversation/conversationToolProtection';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

jest.mock('../../ragConversation/conversationExecutionNative');
function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}
test.each(['clean', 'post-provider epoch read unsettled'] as const)(
  'the ordinary generated catalog selects the exact mounted Daily Report (%s)',
  async fault => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-overview-report-'));
    const savedPhase = AppState.currentState;
    const savedNative = NativeModules.ConversationExecutionModule;
    AppState.currentState = 'active';
    const todaySpy = jest
      .spyOn(today, 'todayIdentity')
      .mockReturnValue(identity);
    const listeners = new Set<(event: ConversationExecutionEvent) => void>();
    let generation: string | null = '00000000-0000-4000-8000-000000000001';
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: async () => generation,
    };
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => Boolean(generation),
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    const f = await dailyArtifactFixture(join(dir, 'overview.sqlite'));
    const opened = jest.fn();
    const refreshed = { ...reference, evidenceId: 'refreshed-evidence' };
    const resolve = jest.fn(f.services.dailyReportSources);
    const view = await render(
      <Mounted
        active
        store={f.store}
        services={{ ...f.services, dailyReportSources: resolve }}
        onOpenSource={opened}
      />,
    );
    try {
      const signal = new AbortController().signal;
      const input = {
        query: 'current saved report',
        view: 'overview_daily_report',
      };
      const tool = (live: boolean) =>
        createConversationToolBundle({
          data: f.data,
          registry: f.registry,
          observer: { inputOrigin: 'composer' },
          researchInputs: createResearchInputTracker(f.registry),
          publicSearchSucceeded: false,
          overviewDailyReport: f.services.dailyReport,
          captureOverviewDailyReportProtection,
          ...(live
            ? { preparationOwner: { operationRunId: 'owned', signal } }
            : {}),
        }).tools.find(
          candidate => candidate.id === 'local-generated-artifacts',
        )!;
      expect(tool(false).parseInput(input)).toBeUndefined();
      const live = tool(true);
      expect(live.parseInput(input)).toEqual(input);
      expect(live.parseInput({ ...input, cursor: 'invalid' })).toBeUndefined();
      const lookup = jest.spyOn(f.services.dailyReport, 'lookup');
      const request = {
        operationRunId: 'owned',
        operationKey: 'daily-overview',
        input,
        signal,
        resultLimit: 1,
        maxPayloadBytes: 4096,
        allowedScope: { sourceKinds: ['generated_artifact' as const] },
      };
      const get = async () => {
        const result = await live.search(request);
        if ('status' in result)
          throw new Error('Expected the bounded exact catalog result.');
        return result.items;
      };
      await waitFor(() =>
        expect(
          screen.getByTestId('overview-artifact-daily-report-create'),
        ).toBeEnabled(),
      );
      lookup.mockClear();
      await live.search({
        ...request,
        allowedScope: { sourceKinds: ['personal_record'] },
      });
      await live.search({ ...request, operationRunId: 'other' });
      expect(lookup).not.toHaveBeenCalled();
      expect(await get()).toEqual([]);
      expect(f.generate).not.toHaveBeenCalled();
      let armed = false;
      let unsettledReads = 0;
      const original = f.generate.getMockImplementation();
      if (fault !== 'clean' && !original)
        throw new Error('Missing synthetic provider');
      if (fault !== 'clean' && original) {
        let finishedProviderCalls = 0;
        f.generate.mockImplementation(async (...args) => {
          const answer = await original.apply(f.model, args);
          // This real mounted request spends one call on intent, then one on report output.
          armed ||= ++finishedProviderCalls === 2;
          return answer;
        });
        const execute = f.database.execute.bind(f.database);
        jest
          .spyOn(f.database, 'execute')
          .mockImplementation(async (query, args) => {
            const result = await execute(query, args);
            if (
              !armed ||
              query !==
                'SELECT mutations, deletions FROM health_context_generation WHERE singleton = 1'
            )
              return result;
            armed = false;
            unsettledReads++;
            const [row] = result.rows;
            if (typeof row?.mutations !== 'number')
              throw new Error('Missing real generation');
            return {
              ...result,
              rows: [{ ...row, mutations: row.mutations + 1 }],
            };
          });
      }
      await fireEvent.press(
        screen.getByTestId('overview-artifact-daily-report-create'),
      );
      await screen.findByTestId('overview-artifact-daily-report-body');
      const before = await f.reportStorage.lookup(identity);
      if (before.status !== 'saved')
        throw new Error('No protected daily head.');
      const modelCalls = f.generate.mock.calls.length;
      // The saved report is shown as saved: displaying it resolves no source.
      expect(resolve).not.toHaveBeenCalled();
      resolve
        .mockResolvedValueOnce({ status: 'current', sources: [reference] })
        .mockResolvedValueOnce({ status: 'current', sources: [refreshed] });
      const strip = 'overview-daily-report-source-citation-strip';
      expect(screen.queryByTestId(strip)).toBeNull();
      await fireEvent.press(
        screen.getByRole('button', { name: '기록 출처 확인' }),
      );
      expect(screen.getByTestId(strip)).toHaveProp('horizontal', true);
      expect(screen.getByTestId(strip)).toHaveProp(
        'directionalLockEnabled',
        true,
      );
      expect(screen.getByTestId(strip)).toHaveProp(
        'alwaysBounceVertical',
        false,
      );
      expect(screen.getByTestId(strip)).toHaveProp(
        'showsVerticalScrollIndicator',
        false,
      );
      await fireEvent.press(
        screen.getByRole('button', { name: '기록 출처 1 열기' }),
      );
      expect(opened).toHaveBeenCalledWith(refreshed);
      const modes = resolve.mock.calls.map(args => args[4]);
      expect(modes).toEqual(['presentation', undefined]);
      expect(modelCalls).toBe(2);
      expect(unsettledReads).toBe(fault === 'clean' ? 0 : 1);
      const items = await get();
      expect(items).toHaveLength(1);
      const item = items[0]!;
      expect(f.registry.resolve(item)).toMatchObject({
        sourceId: before.runId,
        locator: { type: 'daily_report', view: 'overview_daily_report' },
      });
      expect(screen.getByText(/평소 기록과 비교하지 않아/)).toBeOnTheScreen();
      expect(item.content).not.toContain(reportObservation.id);
      expect(JSON.parse(item.content).sections[0]).toMatchObject({
        summary: expect.stringMatching(/평소 기록과 비교하지 않아/),
        supportingSources: [],
      });
      expect(f.generate).toHaveBeenCalledTimes(modelCalls);
      const captured = await captureConversationSources(
        items,
        f.registry,
        signal,
      );
      expect(captured.sources).toHaveLength(1);
      expect(captured.sources[0]).toMatchObject({
        kind: 'generated_summary',
        id: before.runId,
      });
      // Yesterday's report remains saved, but this exact view cannot substitute it.
      todaySpy.mockReturnValue(createDailyReportIdentity('2035-01-02', 'UTC'));
      expect(await get()).toEqual([]);
      expect((await f.reportStorage.lookup(identity)).status).toBe('saved');
      todaySpy.mockReturnValue(identity);
      generation = null;
      await act(async () => {
        for (const listener of listeners)
          listener({ kind: 'protectedData', available: false });
      });
      expect(await f.registry.revalidateEvidence(items, signal)).toBe(false);
      expect(await get()).toEqual([]);
      expect(
        screen.getByTestId('overview-artifact-daily-report-body'),
      ).toBeVisible();
      generation = '00000000-0000-4000-8000-000000000002';
      expect(await f.registry.revalidateEvidence(items, signal)).toBe(false);
      await act(async () => {
        await f.repository.delete('health_observation', reportObservation.id);
        notifyLocalSourceDeleted('local', new Set([reportObservation.id]));
      });
      expect(await get()).toEqual([]);
    } finally {
      await view.unmount();
      f.close();
      todaySpy.mockRestore();
      AppState.currentState = savedPhase;
      NativeModules.ConversationExecutionModule = savedNative;
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
