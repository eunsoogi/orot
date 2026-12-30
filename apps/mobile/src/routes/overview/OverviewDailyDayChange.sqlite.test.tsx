import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { notifyExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import {
  dailyCard,
  dailyConnect,
  dailyCreate,
  dailyDayChangeFixture,
  midnights,
  minutesFrom,
  observationAt,
} from './testSupport/dailyDayChangeFixture';
import { pairRows } from '../../../test-support/pairRows';

const waiting = '오늘 기록이 아직 없어요. 기록이 생기면 분석할 수 있어요.';
const needed = '분석하려면 앱에 저장된 건강 기록이 필요해요.';
const ready = '아직 오늘의 일일 요약이 없어요.';
const hidden = { includeHiddenElements: true };

function expectWaiting() {
  expect(screen.getByText(waiting)).toBeVisible();
  expect(screen.queryByText(needed)).toBeNull();
  expect(screen.queryByTestId(dailyConnect)).toBeNull();
  // The caption is ordinary readable text and the action keeps its name,
  // role and disabled state for VoiceOver.
  expect(screen.getByRole('button', { name: '분석하기', disabled: true })).toBe(
    screen.getByTestId(dailyCreate),
  );
}

function expectReady() {
  expect(screen.getByText(ready)).toBeVisible();
  expect(screen.queryByText(waiting)).toBeNull();
  expect(screen.queryByText(needed)).toBeNull();
  expect(screen.getByTestId(dailyCreate)).toBeEnabled();
}

test.each(
  pairRows(midnights, ['left open', 'returned to', 'restarted'] as const).map(
    ([[zone, day, midnight], path]) => [zone, day, path, midnight] as const,
  ),
)(
  'in %s after %s the Daily card %s over midnight waits for the first record',
  async (zone, day, path, midnight) => {
    const eve = minutesFrom(midnight, -1);
    const f = await dailyDayChangeFixture({ zone, day, now: eve });
    try {
      await f.repository.put(
        'health_observation',
        observationAt(minutesFrom(midnight, -30)),
      );
      // 23:59: the day still has its record.
      await f.open();
      await waitFor(() => expect(f.check).toHaveBeenCalledTimes(1));
      await act(async () => {
        await f.check.mock.results[0]!.value;
      });
      expectReady();

      // 00:00 exactly.
      if (path === 'left open') {
        f.setClock(midnight);
        await f.repaint();
      } else if (path === 'returned to') {
        await f.move('background');
        f.setClock(midnight);
        // Leaving and the passing of midnight change nothing by themselves.
        expect(screen.getByText(ready, hidden)).toBeTruthy();
        await f.move('active');
      } else {
        await f.closeCard();
        f.setClock(midnight);
        await f.open();
      }
      await screen.findByText(waiting);
      expectWaiting();
      const card = screen.getByTestId(dailyCard);
      await fireEvent.press(screen.getByTestId(dailyCreate));

      // Leaving and returning keeps the settled text without another read.
      const checks = f.check.mock.calls.length;
      await f.move('background');
      expect(screen.getByText(waiting, hidden)).toBeTruthy();
      await f.move('active');
      expectWaiting();
      expect(f.check).toHaveBeenCalledTimes(checks);

      // The first record of the new day.
      const first = minutesFrom(midnight, 5);
      f.setClock(minutesFrom(first, 1));
      await f.repository.put('health_observation', observationAt(first));
      await act(async () => notifyExplicitHealthDataRefresh());
      await screen.findByText(ready);
      expectReady();
      expect(screen.getByTestId(dailyCard)).toBe(card);
      expect(f.services.sendRagMessage).not.toHaveBeenCalled();
      expect(f.generate).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);
