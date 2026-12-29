import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { notifyExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { identity } from './testSupport/overviewDailyArtifactTestFixture';
import {
  dailyCard,
  dailyConnect,
  dailyCreate,
  dailyDayChangeFixture,
  observationAt,
} from './testSupport/dailyDayChangeFixture';

const refusal =
  '이 날짜에 사용할 기록을 찾지 못했어요. 건강 기록을 확인하거나 가져온 뒤 다시 시도해 주세요.';
const earlier = observationAt('2034-12-31T10:00:00.000Z');
const todays = observationAt('2035-01-01T10:00:00.000Z');
const later = observationAt('2035-01-01T11:00:00.000Z');

test.each(
  (
    [
      ['records of other days', [earlier]],
      ['no record at all', []],
    ] as const
  ).flatMap(([name, rows]) =>
    (['tab return', 'first new record'] as const).map(
      transition => [name, transition, rows] as const,
    ),
  ),
)(
  'analyzing a saved summary again with %s left preserves its notice through %s',
  async (_name, transition, left) => {
    const f = await dailyDayChangeFixture({
      zone: 'UTC',
      day: '2035-01-01',
      now: '2035-01-01T12:00:00.000Z',
    });
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const announced = () =>
      announce.mock.calls.filter(([text]) => text === refusal).length;
    const again = async () => {
      await fireEvent.press(screen.getByTestId(`${dailyCard}-details`));
      const button = screen.getByTestId('overview-daily-report-regenerate');
      expect(button).toBeEnabled();
      await fireEvent.press(button);
    };
    const send = f.services.sendRagMessage;
    try {
      for (const row of [...left, todays])
        await f.repository.put('health_observation', row);
      await f.open();
      await waitFor(() => expect(f.check).toHaveBeenCalledTimes(1));
      await act(async () => {
        await f.check.mock.results[0]!.value;
      });
      await fireEvent.press(screen.getByTestId(dailyCreate));
      const body = await screen.findByTestId(`${dailyCard}-body`);
      expect(screen.queryByText(refusal)).toBeNull();
      const cited = await f.reportStorage.lookup(identity);
      if (cited.status !== 'saved') throw new Error('Expected a summary');
      const savedPresentation = await f.reportStorage.lookup(
        identity,
        undefined,
        'overview-presentation',
      );
      await f.repository.delete('health_observation', todays.id);
      const takeaway = body.children[0];
      const requests = f.generate.mock.calls.length;
      const changes = async () =>
        (await f.database.execute('SELECT total_changes() AS n')).rows[0]!.n;
      const before = await changes();

      await again();
      expect(await screen.findByText(refusal)).toBeVisible();
      expect(announced()).toBe(1);
      expect(screen.queryByTestId(dailyConnect)).toBeNull();
      // Each press is answered, and leaving the app keeps the answer.
      await again();
      await waitFor(() => expect(announced()).toBe(2));
      await f.move('background');
      await f.move('active');
      expect(screen.getByText(refusal)).toBeVisible();
      expect(announced()).toBe(2);
      expect(screen.getByTestId(`${dailyCard}-body`)).toBe(body);
      expect(body.children[0]).toBe(takeaway);
      expect(send).toHaveBeenCalledTimes(1);
      expect(f.generate).toHaveBeenCalledTimes(requests);
      expect(await changes()).toBe(before);

      // A retained hook may hide its text when a different tab is selected.
      // Its return is not a new press and must not announce the notice again.
      if (transition === 'tab return') {
        await f.switchTab(false);
        expect(screen.queryByText(refusal)).toBeNull();
        await f.switchTab(true);
        expect(await screen.findByText(refusal)).toBeVisible();
        expect(announced()).toBe(2);
      }
      await f.protect(false);
      expect(screen.getByText(refusal)).toBeVisible();
      await f.protect(true);
      expect(screen.getByText(refusal)).toBeVisible();
      expect(announced()).toBe(2);
      const unchanged = await f.reportStorage.lookup(identity);
      expect(unchanged).toMatchObject({
        revision: cited.revision,
        runId: cited.runId,
      });

      // An unrelated day commit cannot clear the genuine current-day notice.
      await f.repository.put(
        'health_observation',
        observationAt('2034-12-30T10:00:00.000Z'),
      );
      await act(async () => notifyExplicitHealthDataRefresh());
      expect(screen.getByText(refusal)).toBeVisible();

      // The first replacement record of today clears the notice without a new
      // press, report rewrite or model call. The old cited row stays deleted.
      await f.repository.put('health_observation', later);
      await act(async () => notifyExplicitHealthDataRefresh());
      await waitFor(() => expect(screen.queryByText(refusal)).toBeNull());
      expect(send).toHaveBeenCalledTimes(1);
      expect(f.generate).toHaveBeenCalledTimes(requests);
      // The display remains the exact committed report. Strict reuse still
      // detects that its original citation was deleted/changed.
      expect(
        await f.reportStorage.lookup(
          identity,
          undefined,
          'overview-presentation',
        ),
      ).toEqual(savedPresentation);
      expect(await f.reportStorage.lookup(identity)).toMatchObject({
        status: 'stale',
        revision: cited.revision,
        runId: cited.runId,
      });
      expect(announced()).toBe(2);
      await again();
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(screen.queryByText(refusal)).toBeNull();
      await act(async () => {
        await send.mock.results.at(-1)!.value;
      });
      const renewed = await f.reportStorage.lookup(identity);
      expect(renewed).toMatchObject({
        status: 'saved',
        revision: cited.revision + 1,
      });
      expect(renewed).not.toMatchObject({ runId: cited.runId });
      expect(announced()).toBe(2);
    } finally {
      announce.mockRestore();
      await f.close();
    }
  },
);
