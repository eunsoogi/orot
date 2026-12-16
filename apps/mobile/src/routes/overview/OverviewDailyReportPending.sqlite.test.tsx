import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { refreshHold } from './testSupport/overviewRefreshHold';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { createOverviewDailyPublication } from './overviewDailyPublication';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

const scene = registerOverviewNativeSceneFixture();

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

const body = 'overview-artifact-daily-report-body';
const retry = 'overview-artifact-daily-report-retry';
test.each(['lookup', 'admission'] as const)(
  'Daily resumes only its pending %s and opens the same saved report',
  async pending => {
    const app = captureDisplayTransitions();
    const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    const fixture = await dailyArtifactFixture();
    const publication = createOverviewDailyPublication();
    const gate = refreshHold();
    gate.hold();
    let mounted: Awaited<ReturnType<typeof render>> | undefined;
    let locked = false;
    let checks = 0;
    const probe = jest.fn(async () => {
      if (++checks === 2 && pending === 'admission') await gate.wait();
      return locked
        ? { status: 'denied' }
        : {
            status: 'ready',
            window: '00000000-0000-4000-8000-000000000222',
            lock: '00000000-0000-4000-8000-000000000001',
          };
    });
    scene().dailyReportProbe(probe);
    try {
      const feature = fixture.services.dailyReport;
      const seed = feature.start(identity, { kind: 'reuse_or_generate' });
      if (seed.status !== 'started') throw new Error('Daily seed refused');
      await seed.result;
      const lookup = feature.lookup.bind(feature);
      let reads = 0;
      jest.spyOn(feature, 'lookup').mockImplementation(async (...args) => {
        if (args[2] === 'overview-presentation') {
          expect(locked).toBe(false);
          if (++reads === 1 && pending === 'lookup') {
            await gate.wait();
            return { status: 'error' };
          }
        }
        return lookup(...args);
      });
      mounted = await render(
        <Mounted
          active
          store={fixture.store}
          services={fixture.services}
          detailPublication={publication}
        />,
      );
      await waitFor(() => expect(reads).toBe(1));
      if (pending === 'admission') {
        await screen.findByTestId(body);
        await waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
      }
      const first = screen.queryByTestId(body);
      await act(async () => app.move('inactive'));
      await act(async () => app.move('background'));
      locked = true;
      await act(async () => app.lock());
      await act(async () => gate.release());
      expect(
        screen.queryByText('저장한 일일 보고서를 불러오지 못했어요.'),
      ).toBeNull();
      expect(screen.queryByTestId(body)).toBe(first);
      await act(async () => app.move('active'));
      expect(reads).toBe(1);
      locked = false;
      await act(async () => app.unlock());
      await waitFor(() =>
        expect(publication.current()?.report.status).toBe('saved'),
      );
      expect(screen.queryByTestId(retry)).toBeNull();
      const saved = screen.getByTestId(body);
      if (first) expect(saved).toBe(first);
      const admitted = publication.current();
      const settledChecks = checks;
      await exerciseDisplayTransitions(app, () => {
        expect(screen.getByTestId(body)).toBe(saved);
        expect(publication.current()).toBe(admitted);
        expect(reads).toBe(pending === 'lookup' ? 2 : 1);
        expect(checks).toBe(settledChecks);
      });
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
    } finally {
      gate.release();
      await mounted?.unmount();
      fixture.close();
      clock.mockRestore();
      app.restore();
    }
  },
);
