import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, render, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import {
  conversationToolCatalog,
  projectConversationToolCatalog,
  type ConversationToolCatalog,
} from '../../aiFeatures/integration/conversationToolCatalog';
import type { ConversationToolDeclarations } from '../../conversationTools/conversationToolDeclarations';
import { appColors } from '../../layout/appColors';
import { SettingsAiToolsRoute } from '../SettingsAiToolsRoute';

const generatedSaves = [
  'answer',
  'dailyReport',
  'possibilities',
  'healthSummary',
  'visitQuestions',
];
const pillsOf = (copyKey: string) =>
  within(screen.getByTestId(`settings-ai-tool-${copyKey}-pills`))
    .queryAllByTestId('app-pill')
    .map(pill => ({
      label: pill.props.children as string,
      filled:
        StyleSheet.flatten(pill.props.style).backgroundColor ===
        appColors.primarySoft,
    }));
const filled = (label: string) => ({ label, filled: true });
const neutral = (label: string) => ({ label, filled: false });

test('route support shows as pills from the catalog, not as text fragments', async () => {
  await render(<SettingsAiToolsRoute />);

  expect(pillsOf('health')).toEqual([filled('글 대화'), filled('음성 통화')]);
  expect(pillsOf('recordingTranscript')).toEqual([
    filled('글 대화'),
    filled('음성 통화'),
  ]);
  expect(pillsOf('web')).toEqual([
    filled('글 대화'),
    filled('음성 통화'),
    neutral('검색 동의 필요'),
  ]);
  expect(pillsOf('literature')).toEqual([
    filled('글 대화'),
    filled('음성 통화'),
    neutral('검색 동의 필요'),
  ]);
  const pending = conversationToolCatalog()
    .groups.flatMap(group => group.tools)
    .filter(row => row.live === 'pending')
    .map(row => row.copyKey);
  expect(pending).toEqual(
    expect.arrayContaining(['statedMemory', 'currentStatement']),
  );
  for (const key of generatedSaves) {
    expect(pending).not.toContain(key);
    expect(pillsOf(key)).toEqual([filled('글 대화'), filled('음성 통화')]);
  }
  for (const key of pending)
    expect(pillsOf(key)).toEqual([
      filled('글 대화'),
      neutral('음성 통화 준비 중'),
    ]);

  const page = screen.getByTestId('settings-ai-tools');
  for (const fragment of [
    /글 대화 지원/,
    /음성 통화 지원/,
    /글 대화에서만/,
    /검색 동의 시 지원/,
  ])
    expect(page).not.toHaveTextContent(fragment);
});

test('VoiceOver reads each row as one element with every route in words', async () => {
  await render(<SettingsAiToolsRoute />);

  const health = screen.getByTestId('settings-ai-tool-health');
  expect(health.props.accessible).toBe(true);
  expect(health.props.accessibilityLabel).toBe(
    '건강 기록 확인. 건강 앱에서 가져온 측정값과 기록을 기간별로 확인해요. 글 대화에서 지원. 음성 통화에서 지원.',
  );
  expect(
    screen.getByTestId('settings-ai-tool-web').props.accessibilityLabel,
  ).toMatch(
    /글 대화에서 검색 동의 후 지원\. 음성 통화에서 검색 동의 후 지원\.$/,
  );
  expect(
    screen.getByTestId('settings-ai-tool-statedMemory').props
      .accessibilityLabel,
  ).toMatch(/글 대화에서 지원\. 음성 통화에서는 준비 중이에요\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-answer').props.accessibilityLabel,
  ).toMatch(/글 대화에서 지원\. 음성 통화에서 지원\.$/);

  // Pills are text inside the row element: no role, no own focus.
  for (const pill of within(health).getAllByTestId('app-pill')) {
    expect(pill.props.accessibilityRole).toBeUndefined();
    expect(pill.props.accessible).not.toBe(true);
  }
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

describe('at the largest accessibility text size', () => {
  const original = Dimensions.get('window');
  afterEach(async () => {
    await act(async () => {
      Dimensions.set({ window: original, screen: original });
    });
  });

  test('pills wrap and grow instead of clipping or truncating', async () => {
    // iOS AX5 scales body text by about 3.1.
    const largest = { ...original, fontScale: 3.12 };
    await act(async () => {
      Dimensions.set({ window: largest, screen: largest });
    });
    await render(<SettingsAiToolsRoute />);

    const row = screen.getByTestId('settings-ai-tool-web');
    const rowStyle = StyleSheet.flatten(row.props.style);
    expect(rowStyle).not.toHaveProperty('height');
    expect(rowStyle).not.toHaveProperty('maxHeight');
    const pills = screen.getByTestId('settings-ai-tool-web-pills');
    expect(StyleSheet.flatten(pills.props.style)).toEqual({
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    });
    for (const pill of within(pills).getAllByTestId('app-pill')) {
      const style = StyleSheet.flatten(pill.props.style);
      for (const key of ['height', 'maxHeight', 'maxWidth', 'overflow'])
        expect(style).not.toHaveProperty(key);
      expect(pill.props.numberOfLines).toBeUndefined();
      expect(pill.props.ellipsizeMode).toBeUndefined();
      expect(pill.props.adjustsFontSizeToFit).toBeUndefined();
      expect(pill.props.allowFontScaling).not.toBe(false);
      expect(pill.props.maxFontSizeMultiplier).toBeUndefined();
    }
  });
});

describe('a synthetic declaration set', () => {
  const declarations = {
    health: {
      id: 'synthetic-health',
      kind: 'read',
      requires: ['health-context-source', 'read-consent'],
      group: 'health',
    },
    web: {
      id: 'synthetic-web',
      kind: 'read',
      requires: ['search-consent', 'read-consent'],
      group: 'search',
    },
    answer: {
      id: 'synthetic-answer',
      kind: 'action',
      requires: ['finalized-user-request'],
      group: 'save',
    },
  } as const satisfies ConversationToolDeclarations;
  const catalogFor = (
    set: ConversationToolDeclarations,
    liveRegistered: readonly string[],
  ) =>
    projectConversationToolCatalog(
      set,
      liveRegistered,
    ) as unknown as ConversationToolCatalog;

  test('pills follow a route state change with no screen change', async () => {
    const view = await render(
      <SettingsAiToolsRoute
        catalog={catalogFor(declarations, ['synthetic-web'])}
      />,
    );
    expect(pillsOf('health')).toEqual([filled('글 대화')]);
    // The request has a source but the registration omits the tool.
    expect(
      screen.getByTestId('settings-ai-tool-health').props.accessibilityLabel,
    ).toMatch(/글 대화에서 지원\. 음성 통화에서는 쓰지 않아요\.$/);
    expect(pillsOf('answer')).toEqual([
      filled('글 대화'),
      neutral('음성 통화 준비 중'),
    ]);
    expect(screen.getByTestId('settings-ai-tools-live-gap')).toBeTruthy();

    // The same screen, with Live registering the health tool too.
    await view.rerender(
      <SettingsAiToolsRoute
        catalog={catalogFor(declarations, [
          'synthetic-web',
          'synthetic-health',
        ])}
      />,
    );
    expect(pillsOf('health')).toEqual([filled('글 대화'), filled('음성 통화')]);
    expect(
      screen.getByTestId('settings-ai-tool-health').props.accessibilityLabel,
    ).toMatch(/글 대화에서 지원\. 음성 통화에서 지원\.$/);
  });

  test('when every tool supports every route, all pills show and no summary', async () => {
    const everywhere = {
      health: { ...declarations.health, requires: [] },
      web: { ...declarations.web, requires: [] },
      answer: { ...declarations.answer, requires: [] },
    } as const satisfies ConversationToolDeclarations;
    await render(
      <SettingsAiToolsRoute
        catalog={catalogFor(everywhere, [
          'synthetic-health',
          'synthetic-web',
          'synthetic-answer',
        ])}
      />,
    );
    for (const key of ['health', 'web', 'answer'])
      expect(pillsOf(key)).toEqual([filled('글 대화'), filled('음성 통화')]);
    expect(screen.queryByTestId('settings-ai-tools-live-gap')).toBeNull();
    expect(screen.getByTestId('settings-ai-tools')).not.toHaveTextContent(
      /지금은 글 대화에서 써요/,
    );
  });
});
