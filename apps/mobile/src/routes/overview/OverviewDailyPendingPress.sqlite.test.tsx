import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import {
  dailyCard,
  dailyCreate,
  dailyDayChangeFixture,
  observationAt,
} from './testSupport/dailyDayChangeFixture';

const waiting = '오늘 기록이 아직 없어요. 기록이 생기면 분석할 수 있어요.';
const needed = '분석하려면 앱에 저장된 건강 기록이 필요해요.';
const ready = '아직 오늘의 일일 요약이 없어요.';
const regenerate = 'overview-daily-report-regenerate';
const earlier = observationAt('2034-12-31T10:00:00.000Z');
const todays = observationAt('2035-01-01T10:00:00.000Z');

/** The card of a noon whose record checks wait until they are released. */
async function heldCard(rows: readonly (typeof earlier)[]) {
  const f = await dailyDayChangeFixture({
    zone: 'UTC',
    day: '2035-01-01',
    now: '2035-01-01T12:00:00.000Z',
  });
  for (const row of rows) await f.repository.put('health_observation', row);
  const read = f.check.getMockImplementation()!;
  let gate = deferred<void>();
  f.check.mockImplementation(async (...input) => {
    await gate.promise;
    return read(...input);
  });
  return {
    ...f,
    hold: () => {
      gate = deferred<void>();
    },
    release: () => act(async () => gate.resolve()),
    changes: async () =>
      (await f.database.execute('SELECT total_changes() AS n')).rows[0]!.n,
    async openHeld() {
      await f.open();
      await waitFor(() => expect(f.check).toHaveBeenCalledTimes(1));
      expect(screen.getByText(ready)).toBeVisible();
    },
    async pressTwice(id = dailyCreate) {
      await fireEvent.press(screen.getByTestId(id));
      const again = screen.queryByTestId(id);
      if (again) await fireEvent.press(again);
    },
  };
}

test.each([
  ['records of other days only', [earlier], waiting],
  ['no record at all', [], needed],
] as const)(
  'a press during the check starts nothing with %s',
  async (_name, rows, text) => {
    const f = await heldCard(rows);
    try {
      await f.openHeld();
      const changes = await f.changes();
      const shown = JSON.stringify(screen.toJSON());
      await f.pressTwice();
      expect(f.services.sendRagMessage).not.toHaveBeenCalled();
      // Waiting looks exactly like the card before the press.
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
      await f.release();
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.getByTestId(dailyCreate)).toBeDisabled();
      expect(f.services.sendRagMessage).not.toHaveBeenCalled();
      expect(f.generate).not.toHaveBeenCalled();
      expect(await f.changes()).toBe(changes);
    } finally {
      await f.close();
    }
  },
);

test('two presses during the check start one analysis when today has a record', async () => {
  const f = await heldCard([todays]);
  try {
    await f.openHeld();
    await f.pressTwice();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    await f.release();
    expect(await screen.findByTestId(`${dailyCard}-body`)).toBeVisible();
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});

test('a press during a check that fails starts the analysis as before', async () => {
  const f = await heldCard([]);
  try {
    f.openOwner.mockRejectedValue(new Error('synthetic read failure'));
    await f.openHeld();
    await f.pressTwice();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    await f.release();
    await waitFor(() =>
      expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1),
    );
  } finally {
    await f.close();
  }
});

test.each(['tab', 'background', 'lock', 'remount'] as const)(
  'an admitted press during a check starts once without another tap after %s',
  async away => {
    const f = await heldCard([todays]);
    try {
      await f.openHeld();
      await f.pressTwice();
      if (away === 'tab') {
        await f.switchTab(false);
        await f.switchTab(true);
      } else if (away === 'remount') {
        await f.closeCard();
        await f.open();
      } else {
        if (away === 'lock') await f.protect(false);
        await f.move('background');
        await f.move('active');
        if (away === 'lock') await f.protect(true);
      }
      expect(f.services.sendRagMessage).not.toHaveBeenCalled();
      await f.release();
      await waitFor(() =>
        expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1),
      );
      expect(await screen.findByTestId(`${dailyCard}-body`)).toBeVisible();
      expect(f.generate).toHaveBeenCalled();
      expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  },
);

test('a held press returning without records shows the existing missing message', async () => {
  const f = await heldCard([]);
  try {
    await f.openHeld();
    await f.pressTwice();
    await f.switchTab(false);
    await f.switchTab(true);
    await f.release();
    expect(await screen.findByText(needed)).toBeVisible();
    expect(screen.getByTestId(dailyCreate)).toBeDisabled();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test('a press whose day ended during the check moves the card on', async () => {
  const f = await heldCard([todays]);
  try {
    await f.openHeld();
    await fireEvent.press(screen.getByTestId(dailyCreate));
    f.setClock('2035-01-02T00:01:00.000Z');
    await f.release();
    expect(await screen.findByText(waiting)).toBeVisible();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test('a saved summary is analyzed again only while its day has a record', async () => {
  const f = await heldCard([todays]);
  try {
    await f.release();
    await f.open();
    await waitFor(() => expect(f.check).toHaveBeenCalledTimes(1));
    await act(async () => {
      await f.check.mock.results[0]!.value;
    });
    await fireEvent.press(screen.getByTestId(dailyCreate));
    const body = await screen.findByTestId(`${dailyCard}-body`);
    const send = f.services.sendRagMessage;
    expect(send).toHaveBeenCalledTimes(1);
    for (const [records, starts, returns] of [
      ['other-day', 1, false],
      ['today', 2, true],
    ] as const) {
      const answer = deferred<typeof records>();
      f.check.mockImplementation(() => answer.promise);
      await fireEvent.press(screen.getByTestId(`${dailyCard}-details`));
      await f.pressTwice(regenerate);
      expect(send).toHaveBeenCalledTimes(1);
      if (returns) {
        await f.move('background');
        await f.move('active');
        expect(screen.getByTestId(`${dailyCard}-body`)).toBe(body);
      }
      await act(async () => answer.resolve(records));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(starts));
      expect(screen.getByTestId(`${dailyCard}-body`)).toBe(body);
      await act(async () => {
        await send.mock.results.at(-1)!.value;
      });
      await waitFor(() =>
        expect(screen.getByTestId(`${dailyCard}-details`)).toBeEnabled(),
      );
    }
  } finally {
    await f.close();
  }
});

test('after a failed analysis a press without records tells why instead of trying again', async () => {
  const f = await heldCard([todays]);
  try {
    await f.release();
    await f.open();
    f.services.sendRagMessage.mockRejectedValue(new Error('synthetic failure'));
    await waitFor(() => expect(f.check).toHaveBeenCalledTimes(1));
    await act(async () => {
      await f.check.mock.results[0]!.value;
    });
    await fireEvent.press(screen.getByTestId(dailyCreate));
    expect(
      await screen.findByText('일일 요약을 완료하지 못했어요.'),
    ).toBeVisible();
    await f.repository.delete('health_observation', todays.id);
    await fireEvent.press(screen.getByTestId(dailyCreate));
    expect(await screen.findByText(needed)).toBeVisible();
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});
