import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  back,
  card,
  mounted,
  readyDailyScene,
} from './testSupport/dailyReturnJourneyFixture';
import { deferred } from '../../../test-support/deferred';
import { notifyRecentSourceSaved } from '../../storage/recentSourceEvents';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { identity } from './testSupport/overviewDailyArtifactTestFixture';
test.each([
  ['possibilities', 'overview-analysis-possibilities', true, false],
  ['possibilities', 'overview-analysis-possibilities', false, true],
  ['health-summary', 'overview-health-pattern', true, false],
  ['health-summary', 'overview-health-pattern', false, true],
] as const)(
  'the admitted Daily press survives %s analysis return (details: %s, records while away: %s)',
  async (route, detail, whileAway, remote) => {
    const h = await mounted(false, remote);
    try {
      const action = await screen.findByTestId(card + '-create');
      await waitFor(() => expect(h.lookup).toHaveBeenCalled());
      await waitFor(() =>
        expect(h.active().modelSelectionPending).not.toBe(true),
      );
      await waitFor(() => expect(h.read).toHaveBeenCalled());
      await waitFor(() => expect(action).toBeEnabled());
      expect(await h.currentRecords()).toBe('today');
      const originalOwner = h.owner();
      await fireEvent.press(action);
      await fireEvent.press(
        await screen.findByTestId('overview-open-analysis-' + route),
      );
      expect(await screen.findByTestId(detail)).toBeVisible();
      if (whileAway) await h.releaseRecords();
      const before = h.lookup.mock.calls.length;
      h.holdModel();
      await back();
      await waitFor(() =>
        expect(h.lookup.mock.calls.length).toBeGreaterThan(before),
      );
      if (!whileAway) {
        expect(h.active().modelSelectionPending).toBe(true);
        await h.releaseRecords();
      }
      await h.releaseModel();
      await waitFor(() =>
        expect(h.active().modelSelectionPending).not.toBe(true),
      );
      expect(h.owner()).toEqual(originalOwner);
      await waitFor(() =>
        expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1),
      );
      await act(async () => {
        expect(
          await Promise.all(h.read.mock.results.map(item => item.value)),
        ).toContain('today');
      });
      expect(await screen.findByTestId(card + '-body')).toBeVisible();
      expect(await h.f.reportStorage.lookup(identity)).toMatchObject({
        status: 'saved',
      });
    } finally {
      await h.close();
    }
  },
);

test.each(['denied', 'record-moved', 'denied-after-record-moved'] as const)(
  'saved detail does not dispatch from a stale eligibility/protection proof: %s',
  async outcome => {
    const h = await mounted(true, false);
    const proof = deferred<void>();
    try {
      const before = await h.f.reportStorage.lookup(identity);
      if (before.status !== 'saved') throw new Error('missing saved fixture');
      const raw = async () =>
        (
          await h.f.database.execute(
            'SELECT r.result_json, h.active_run_id, h.revision, h.deleted FROM symptom_summary_runs r JOIN daily_report_heads h ON h.active_run_id = r.id WHERE h.identity_key = ?',
            [identity.key],
          )
        ).rows;
      const stored = await raw();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        active_run_id: before.runId,
        revision: before.revision,
        deleted: 0,
        result_json: expect.any(String),
      });
      await h.releaseRecords();
      const details = await screen.findByTestId(card + '-details');
      await waitFor(() => expect(details).toBeEnabled());
      await fireEvent.press(details);
      const regenerate = await screen.findByTestId(
        'overview-daily-report-regenerate',
      );
      const probe = jest.fn(async () => {
        await proof.promise;
        return outcome !== 'record-moved'
          ? { status: 'denied' }
          : readyDailyScene();
      });
      h.setProbe(probe);
      await fireEvent.press(regenerate);
      await waitFor(() => expect(probe).toHaveBeenCalledTimes(1));
      await act(async () =>
        expect(await h.read.mock.results[0]!.value).toBe('today'),
      );
      expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
      expect(await h.f.reportStorage.lookup(identity)).toEqual(before);
      if (outcome !== 'denied') {
        await act(async () => {
          await h.f.repository.put('health_observation', {
            ...reportObservation,
            effectiveAt: '2034-12-31T01:00:00Z',
          });
          notifyRecentSourceSaved();
        });
      }
      const checked = h.read.mock.calls.length;
      await act(async () => proof.resolve());
      if (outcome === 'record-moved') {
        await waitFor(() =>
          expect(h.read.mock.calls.length).toBeGreaterThan(checked),
        );
        await act(async () =>
          expect(await h.read.mock.results.at(-1)!.value).toBe('other-day'),
        );
        expect(
          await screen.findByText(
            '이 날짜에 사용할 기록을 찾지 못했어요. 건강 기록을 확인하거나 가져온 뒤 다시 시도해 주세요.',
          ),
        ).toBeVisible();
        expect(h.read.mock.calls.length).toBeGreaterThanOrEqual(2);
      } else {
        expect(h.read).toHaveBeenCalledTimes(checked);
      }
      expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
      h.setProbe(readyDailyScene);
      await back();
      expect(await screen.findByTestId(card + '-body')).toBeVisible();
      await fireEvent.press(await screen.findByTestId(card + '-details'));
      expect(
        await screen.findByTestId('overview-analysis-daily-summary'),
      ).toBeVisible();
      expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
      expect(await raw()).toEqual(stored);
      const latest = await h.f.reportStorage.lookup(identity);
      if (outcome === 'denied') expect(latest).toEqual(before);
      else
        expect(latest).toMatchObject({
          status: 'stale',
          sourceStatus: 'stale',
          runId: before.runId,
          revision: before.revision,
        });
      if (outcome === 'denied') {
        await fireEvent.press(
          await screen.findByTestId('overview-daily-report-regenerate'),
        );
        await waitFor(() =>
          expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1),
        );
      }
    } finally {
      proof.resolve();
      await h.close();
    }
  },
);

test('a real later model-selection failure retires the held press; an explicit retry still creates once', async () => {
  const h = await mounted(false, true);
  try {
    const initial = await screen.findByTestId(card + '-create');
    await waitFor(() => expect(initial).toBeEnabled());
    await waitFor(() => expect(h.read).toHaveBeenCalled());
    await fireEvent.press(initial);
    await fireEvent.press(
      await screen.findByTestId('overview-open-analysis-health-summary'),
    );
    expect(await screen.findByTestId('overview-health-pattern')).toBeVisible();
    h.holdModel();
    await back();
    await waitFor(() => expect(h.active().modelSelectionPending).toBe(true));
    await h.releaseRecords();
    await h.releaseModel(true);
    await waitFor(() => expect(h.active().modelSelectionFailed).toBe(true));
    expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
    h.allowModel();
    const retry = await screen.findByTestId(card + '-create');
    await waitFor(() => expect(retry).toBeEnabled());
    expect(h.active().modelSelectionFailed).toBe(true);
    expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
    await fireEvent.press(retry);
    await waitFor(() =>
      expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1),
    );
    expect(await screen.findByTestId(card + '-body')).toBeVisible();
  } finally {
    await h.close();
  }
});
