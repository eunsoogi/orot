import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { back, card, mounted } from './testSupport/dailyReturnJourneyFixture';
import { exerciseDailyHistorySource } from './testSupport/overviewDailyHistoryJourney';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { identity } from './testSupport/overviewDailyArtifactTestFixture';

test('the saved detail regeneration survives Back during the real protected record check', async () => {
  const h = await mounted(true, false);
  try {
    const before = await h.f.reportStorage.lookup(identity);
    expect(before.status).toBe('saved');
    if (before.status !== 'saved') throw new Error('missing saved fixture');
    const details = await screen.findByTestId(card + '-details');
    await waitFor(() => expect(details).toBeEnabled());
    await fireEvent.press(details);
    expect(
      await screen.findByTestId('overview-analysis-daily-summary'),
    ).toBeVisible();
    const regenerate = await screen.findByTestId(
      'overview-daily-report-regenerate',
    );
    expect(await h.currentRecords()).toBe('today');
    const originalOwner = h.owner();
    await fireEvent.press(regenerate);
    await waitFor(() => expect(h.read).toHaveBeenCalled());
    await back();
    expect(await h.f.reportStorage.lookup(identity)).toEqual(before);
    await h.releaseRecords();
    expect(await screen.findByTestId(card + '-body')).toBeVisible();
    await fireEvent.press(await screen.findByTestId(card + '-details'));
    expect(
      await screen.findByTestId('overview-analysis-daily-summary'),
    ).toBeVisible();
    expect(h.owner()).toEqual(originalOwner);
    await waitFor(() =>
      expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1),
    );
    await act(async () => {
      expect(
        await Promise.all(h.read.mock.results.map(item => item.value)),
      ).toContain('today');
    });
    await waitFor(async () =>
      expect(await h.f.reportStorage.lookup(identity)).toMatchObject({
        status: 'saved',
        revision: before.revision + 1,
      }),
    );
  } finally {
    await h.close();
  }
});

const detailID = 'overview-analysis-daily-summary';
const regenerateID = 'overview-daily-report-regenerate';

async function openAndHold(h: Awaited<ReturnType<typeof mounted>>) {
  const details = await screen.findByTestId(card + '-details');
  await waitFor(() => expect(details).toBeEnabled());
  await fireEvent.press(details);
  const oldBody = await screen.findByTestId(detailID);
  expect(oldBody).toBeVisible();
  const regenerate = await screen.findByTestId(regenerateID);
  await waitFor(() => expect(regenerate).toBeEnabled());
  const initialRead = h.read.mock.calls.length;
  await fireEvent.press(regenerate);
  await fireEvent.press(regenerate);
  await waitFor(() => expect(h.read).toHaveBeenCalledTimes(initialRead + 1));
  return oldBody;
}

test.each(['background', 'lock', 'history'] as const)(
  'a held native saved-detail press starts once after actual %s return and adopts the new revision',
  async away => {
    const h = await mounted(true, false, true);
    try {
      const before = await h.f.reportStorage.lookup(identity);
      if (before.status !== 'saved') throw new Error('missing saved fixture');
      expect(await h.currentRecords()).toBe('today');
      const oldBody = await openAndHold(h);
      const originalOwner = h.owner();
      const resolve = h.sourceResolver;
      const whileAway = async () => {
        await h.releaseRecords();
        expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
        expect(await h.f.reportStorage.lookup(identity)).toEqual(before);
      };
      if (away === 'history') {
        await exerciseDailyHistorySource(back, whileAway);
      } else {
        if (away === 'lock') await h.protect(false);
        await h.move('background');
        await whileAway();
        if (away === 'lock') await h.protect(true);
        await h.move('active');
      }
      expect(await screen.findByTestId(detailID)).toBeVisible();
      expect(h.owner()).toEqual(originalOwner);
      await waitFor(() =>
        expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1),
      );
      await act(async () => {
        expect(
          await Promise.all(h.read.mock.results.map(item => item.value)),
        ).toContain('today');
      });
      await waitFor(async () =>
        expect(await h.f.reportStorage.lookup(identity)).toMatchObject({
          status: 'saved',
          runId: 'synthetic-run-2',
          revision: before.revision + 1,
        }),
      );
      await waitFor(() =>
        expect(screen.getByTestId(regenerateID)).toBeEnabled(),
      );
      expect(screen.getByTestId(detailID)).toBe(oldBody);
      const sources = await screen.findByTestId(
        'overview-daily-report-source-detail-sources',
      );
      await fireEvent.press(sources);
      await waitFor(() =>
        expect(resolve).toHaveBeenCalledWith(
          identity,
          'synthetic-run-2',
          before.revision + 1,
          expect.any(AbortSignal),
          expect.any(String),
        ),
      );
      expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1);
      await back();
      expect(await screen.findByTestId(card + '-body')).toBeVisible();
      await fireEvent.press(await screen.findByTestId(card + '-details'));
      await fireEvent.press(
        await screen.findByTestId(
          'overview-daily-report-source-detail-sources',
        ),
      );
      await waitFor(() =>
        expect(resolve.mock.calls.at(-1)?.slice(0, 3)).toEqual([
          identity,
          'synthetic-run-2',
          before.revision + 1,
        ]),
      );
      expect(h.f.services.sendRagMessage).toHaveBeenCalledTimes(1);
    } finally {
      await h.close();
    }
  },
);

test('the native saved-detail refusal survives Back without a second announcement or model send', async () => {
  const h = await mounted(true, false, true);
  const refusal =
    '이 날짜에 사용할 기록을 찾지 못했어요. 건강 기록을 확인하거나 가져온 뒤 다시 시도해 주세요.';
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const count = () =>
    announce.mock.calls.filter(([text]) => text === refusal).length;
  try {
    const previous = await h.f.reportStorage.lookup(
      identity,
      undefined,
      'overview-presentation',
    );
    if (previous.status !== 'saved') throw new Error('missing saved fixture');
    await openAndHold(h);
    await back();
    expect(await screen.findByTestId(card + '-body')).toBeVisible();
    await h.f.repository.delete('health_observation', reportObservation.id);
    expect(await h.currentRecords()).toBe('none');
    await h.releaseRecords();
    await fireEvent.press(await screen.findByTestId(card + '-details'));
    expect(await screen.findByText(refusal)).toBeVisible();
    expect(count()).toBe(1);
    expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
    expect(
      await h.f.reportStorage.lookup(
        identity,
        undefined,
        'overview-presentation',
      ),
    ).toEqual(previous);
    await back();
    await fireEvent.press(await screen.findByTestId(card + '-details'));
    expect(await screen.findByText(refusal)).toBeVisible();
    expect(count()).toBe(1);
    expect(h.f.services.sendRagMessage).not.toHaveBeenCalled();
  } finally {
    announce.mockRestore();
    await h.close();
  }
});
