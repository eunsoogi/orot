import '../testSupport/hideConversationSavedRecaps';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { render, screen, within } from '@testing-library/react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import * as civil from '../../i18n/civilTime';
import { replyFocus } from '../../replyNotifications/replyFocus';
import { conversationExecutionNative } from '../conversationExecutionNative';
import {
  dayOf,
  layOutCard,
  openedCard,
  reminderScreen,
  summary,
} from '../testSupport/dailyReminderScreenFixture';
import { cloud, onDevice } from '../testSupport/joinedScreenFixture';
import { DailyReportRoute } from '../../aiFeatures/integration/DailyReportRoute';
import type { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { savedDailyOverviewReport } from '../../routes/overview/testSupport/savedDailyOverviewReport';
import { conversationDailyReportText } from '../../aiFeatures/integration/conversationDailyReportText';
import { dailyReportSectionDisplay } from '../dailyReportSectionDisplay';
import { ConversationMessage } from '../ConversationMessage';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);
const exercise = installDisplayTransitions();
beforeEach(() => {
  jest.spyOn(today, 'todayIdentity').mockReturnValue(dayOf(17));
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});

const missingShort = '이 날짜에 저장된 보고서가 없어요.';
const missingLong =
  missingShort + ' 오늘을 선택해 새로운 보고서를 만들 수 있어요.';
const staleShort = '기록이 바뀌어 저장된 보고서를 표시할 수 없어요.';
const staleLong = staleShort + ' 오늘을 선택해 다시 요약할 수 있어요.';
const oldHeading = '이날의 핵심';
const currentHeading = '오늘의 핵심';
const models = [
  { name: 'on-device', model: onDevice },
  { name: 'external', model: cloud },
];

test.each(models)(
  'past reminder missing without a selector ($name)',
  async ({ model }) => {
    await reminderScreen({ model, day: 16, saved: [17] }, async f => {
      const earlier = await f.rows('earlier');
      expect(await f.press()).toBe('conversation-follow-up');
      const card = within(await openedCard());
      await card.findByText(/이 날짜에 저장된 보고서가 없어요/u);
      expect(card.queryAllByRole('button')).toHaveLength(0);
      await layOutCard();
      await exercise(() =>
        expect(
          screen.getByText(/이 날짜에 저장된 보고서가 없어요/u),
        ).toBeVisible(),
      );
      expect(await f.rows('earlier')).toEqual(earlier);
      expect(f.send).not.toHaveBeenCalled();
      expect(f.start).not.toHaveBeenCalled();
      expect(screen.queryByText(missingLong)).toBeNull();
      expect(screen.getByText(missingShort)).toBeVisible();
    });
  },
  30000,
);

test.each(models)(
  'past reminder saved heading without changing task rows ($name)',
  async ({ model }) => {
    await reminderScreen({ model, day: 16, saved: [16, 17] }, async f => {
      const earlier = await f.rows('earlier');
      expect(await f.press()).toBe('conversation-follow-up');
      const card = within(await openedCard());
      expect(await card.findByText(summary(16))).toBeVisible();
      await layOutCard();
      const current = await f.rows('current');
      await exercise(() => expect(screen.getByText(summary(16))).toBeVisible());
      expect(await f.rows('earlier')).toEqual(earlier);
      expect(await f.rows('current')).toEqual(current);
      expect(f.send).not.toHaveBeenCalled();
      expect(f.start).not.toHaveBeenCalled();
      expect(screen.queryByText(currentHeading)).toBeNull();
      expect(screen.getByText(oldHeading)).toBeVisible();
    });
  },
  30000,
);

test.each([
  ['2023-11-17T14:59:59.900Z', 'root', currentHeading],
  ['2023-11-17T15:00:00.100Z', 'conversation-follow-up', oldHeading],
] as const)(
  'same actual reminder at Seoul midnight %s / %s',
  async (instant, route, heading) => {
    jest.mocked(today.todayIdentity).mockRestore();
    jest.spyOn(civil, 'deviceTimeZone').mockReturnValue('Asia/Seoul');
    // Fake only the calendar clock; keep SQLite/event scheduling real.
    jest.useFakeTimers({
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
        'nextTick',
        'queueMicrotask',
      ],
    });
    jest.setSystemTime(new Date(instant));
    expect(today.todayIdentity()?.key).toBe(
      dayOf(route === 'root' ? 17 : 18).key,
    );
    await reminderScreen({ model: onDevice, day: 17, saved: [17] }, async f => {
      expect(await f.press()).toBe(route);
      if (route !== 'root') {
        expect(
          await within(await openedCard()).findByText(summary(17)),
        ).toBeVisible();
        await layOutCard();
      } else expect(await screen.findByText(summary(17))).toBeVisible();
      expect(f.start).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
      expect(screen.getByText(heading)).toBeVisible();
    });
  },
  30000,
);

type Feature = ReturnType<typeof createDailyReportFeature>;
function routeFeature(value: unknown) {
  return {
    lookup: jest.fn(async () => value),
    preview: jest.fn(async () => ({ status: 'not_today' })),
    start: jest.fn(),
    retain: jest.fn(() => () => {}),
    active: jest.fn(() => null),
  };
}
test.each([
  ['missing', false, false, missingShort],
  ['missing', true, false, missingLong],
  ['stale', false, false, staleShort],
  ['stale', true, false, staleLong],
  ['stale', true, true, staleShort],
] as const)(
  'daily %s / select enabled=%s / current day=%s',
  async (status, selector, current, expected) => {
    const identity = dayOf(current ? 17 : 16);
    const feature = routeFeature(
      status === 'stale'
        ? { status, runId: 'old', revision: 1, sourceStatus: 'changed' }
        : { status },
    );
    await render(
      <DailyReportRoute
        feature={feature as unknown as Feature}
        initialIdentity={identity}
        providerSelection={null}
        onBack={jest.fn()}
        onChat={jest.fn()}
        inline
        showTodaySelection={selector}
      />,
    );
    const visible =
      status === 'stale'
        ? /기록이 바뀌어 저장된 보고서를 표시할 수 없어요/u
        : /이 날짜에 저장된 보고서가 없어요/u;
    const initial = await screen.findByText(visible);
    expect(
      Boolean(screen.queryByRole('button', { name: '오늘 선택하기' })),
    ).toBe(selector && !current);
    const initialCopy = initial.props.children;
    await exercise(() => expect(screen.getByText(initialCopy)).toBeVisible());
    expect(feature.start).not.toHaveBeenCalled();
    expect(screen.getByText(expected)).toBeVisible();
  },
);

test.each([16, 17])(
  'stored canonical daily heading remains original while actual conversation displays day %s',
  async day => {
    const identity = dayOf(day);
    const saved = {
      ...savedDailyOverviewReport,
      context: { ...savedDailyOverviewReport.context, identity },
    };
    const canonical = conversationDailyReportText(saved);
    const display = dailyReportSectionDisplay(saved);
    const before = JSON.stringify({ saved, canonical, display });
    expect(canonical).toContain(currentHeading);
    await render(
      <ConversationMessage
        message={{
          id: 1,
          role: 'assistant',
          content: canonical,
          dailyReport: {
            identity,
            runId: saved.runId,
            revision: saved.revision,
          },
          dailyReportSections: display,
          citations: [],
        }}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    await exercise(() =>
      expect(screen.getByText('합성 핵심 요약')).toBeVisible(),
    );
    expect(JSON.stringify({ saved, canonical, display })).toBe(before);
    expect(conversationDailyReportText(saved)).toBe(canonical);
    expect(
      screen.getByText(day === 17 ? currentHeading : oldHeading),
    ).toBeVisible();
  },
);
