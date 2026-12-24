import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  dailyConnect,
  dailyCreate,
  dailyDayChangeFixture,
  midnights,
  minutesFrom,
  observationAt,
} from './testSupport/dailyDayChangeFixture';

const [zone, day, midnight] = midnights[0];
const waiting = '오늘 기록이 아직 없어요. 기록이 생기면 분석할 수 있어요.';
const needed = '분석하려면 앱에 저장된 건강 기록이 필요해요.';
const ready = '아직 오늘의 일일 요약이 없어요.';

async function settledCheck(
  f: Awaited<ReturnType<typeof dailyDayChangeFixture>>,
) {
  await waitFor(() => expect(f.check).toHaveBeenCalled());
  await act(async () => {
    await f.check.mock.results.at(-1)!.value;
  });
}

test('a minute after midnight records of earlier days are not reported as missing', async () => {
  const now = minutesFrom(midnight, 1);
  const f = await dailyDayChangeFixture({ zone, day, now });
  try {
    await f.repository.put(
      'health_observation',
      observationAt(minutesFrom(midnight, -600)),
    );
    const changes = async () =>
      (await f.database.execute('SELECT total_changes() AS n')).rows[0]!.n;
    const before = await changes();
    await f.open();
    await settledCheck(f);
    expect(screen.queryByText(needed)).toBeNull();
    expect(screen.getByText(waiting)).toBeVisible();
    expect(screen.getByTestId(dailyCreate)).toBeDisabled();
    expect(screen.queryByTestId(dailyConnect)).toBeNull();
    await fireEvent.press(screen.getByTestId(dailyCreate));
    // The check reads only: no stored row changes and no model is asked.
    expect(await changes()).toBe(before);
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test('without any health record the card keeps its text and the connect action', async () => {
  const now = minutesFrom(midnight, 1);
  const f = await dailyDayChangeFixture({ zone, day, now });
  try {
    await f.open();
    await settledCheck(f);
    expect(screen.getByText(needed)).toBeVisible();
    expect(screen.queryByText(waiting)).toBeNull();
    expect(screen.getByTestId(dailyCreate)).toBeDisabled();
    await fireEvent.press(screen.getByTestId(dailyConnect));
    expect(f.connect).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});

test('a check that cannot be made shows neither text and does not hold the action', async () => {
  const now = minutesFrom(midnight, 1);
  const f = await dailyDayChangeFixture({ zone, day, now });
  try {
    f.openOwner.mockRejectedValue(new Error('synthetic read failure'));
    await f.open();
    await settledCheck(f);
    expect(screen.getByText(ready)).toBeVisible();
    expect(screen.queryByText(needed)).toBeNull();
    expect(screen.queryByText(waiting)).toBeNull();
    expect(screen.queryByTestId(dailyConnect)).toBeNull();
    expect(screen.getByTestId(dailyCreate)).toBeEnabled();
  } finally {
    await f.close();
  }
});

test('a press on the card of the day before moves the card instead of starting an analysis', async () => {
  const eve = minutesFrom(midnight, -1);
  const f = await dailyDayChangeFixture({ zone, day, now: eve });
  try {
    await f.repository.put(
      'health_observation',
      observationAt(minutesFrom(midnight, -30)),
    );
    await f.open();
    await settledCheck(f);
    expect(screen.getByTestId(dailyCreate)).toBeEnabled();
    f.setClock(minutesFrom(midnight, 1));
    await fireEvent.press(screen.getByTestId(dailyCreate));
    expect(await screen.findByText(waiting)).toBeVisible();
    expect(screen.getByTestId(dailyCreate)).toBeDisabled();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});
