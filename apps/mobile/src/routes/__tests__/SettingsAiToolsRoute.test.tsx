import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { SettingsAiToolsRoute } from '../SettingsAiToolsRoute';
import { SettingsRoute } from '../SettingsRoute';
import { settingsRouteResolverOptions } from '../settingsRouteTestSupport';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

const toolRowId = /^settings-ai-tool-(?!.*-pills$).+$/;

const settingsProps = {
  selectedProvider: 'Cached provider label',
  onOpenProviderSettings: jest.fn(),
  onOpenAccounts: jest.fn(),
  onOpenPrivacy: jest.fn(),
  onOpenMemory: jest.fn(),
  onOpenDisplayMode: jest.fn(),
  onOpenNotifications: jest.fn(),
  onOpenPrivacyPolicy: jest.fn(),
};

test('Settings opens the AI tool catalog from one destination row', async () => {
  const onOpenAiTools = jest.fn();
  const view = await render(
    <SettingsRoute
      {...settingsProps}
      selectedAiResolverOptions={settingsRouteResolverOptions()}
      onOpenAiTools={onOpenAiTools}
    />,
  );
  const row = screen.getByTestId('settings-open-ai-tools');
  expect(row.props.accessibilityRole).toBe('button');
  expect(row.props.accessibilityLabel).toBe('AI 도구');
  await fireEvent.press(row);
  expect(onOpenAiTools).toHaveBeenCalledTimes(1);
  await view.unmount();

  // A caller without the destination does not get a dead row.
  await render(
    <SettingsRoute
      {...settingsProps}
      selectedAiResolverOptions={settingsRouteResolverOptions()}
    />,
  );
  expect(screen.queryByTestId('settings-open-ai-tools')).toBeNull();
});

test('shows grouped, read-only tools with both route states', async () => {
  await render(<SettingsAiToolsRoute />);

  expect(screen.getByTestId('settings-ai-tools-title')).toHaveTextContent(
    'AI 도구',
  );
  const gap = screen.getByTestId('settings-ai-tools-live-gap');
  expect(gap).toHaveTextContent(
    '음성 통화에서는 도구 9개를 쓰지 않고 글 대화에서 써요. 각 도구의 상태는 아래 목록에 있어요. 이 중 1개는 음성 통화에서도 쓸 수 있도록 준비 중이에요.',
  );
  // Text-only tools carry no promise of coming to Live.
  expect(gap).not.toHaveTextContent(/아직/);
  expect(screen.getByTestId('settings-ai-tools')).toHaveTextContent(
    /실제 사용은 선택한 AI 모델, 권한과 동의 설정에 따라 달라요/,
  );
  for (const group of ['health', 'records', 'memory', 'saved', 'search']) {
    const section = screen.getByTestId(`settings-ai-tools-group-${group}`);
    expect(within(section).getByRole('header')).toHaveTextContent(
      t(`settings.aiTools.group.${group}` as 'settings.aiTools.group.health'),
    );
  }
  // Read-only: nothing on the page is a control.
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.queryAllByRole('switch')).toHaveLength(0);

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
  ).toMatch(/음성 통화에서는 쓰지 않아요\.$/);
  // Every Live gap has its own row state: eight saves and one composer read.
  const rows = screen.getAllByTestId(toolRowId);
  for (const row of rows) {
    expect(row.props.accessible).toBe(true);
    expect(row.props.accessibilityLabel).toEqual(expect.any(String));
  }
  const rowLabels = rows.map(row => row.props.accessibilityLabel as string);
  expect(
    rowLabels.filter(label => /음성 통화에서는 쓰지 않아요\.$/.test(label)),
  ).toHaveLength(8);
  expect(
    rowLabels.filter(label => /음성 통화에서는 준비 중이에요\.$/.test(label)),
  ).toHaveLength(1);
  expect(
    screen.getByTestId('settings-ai-tool-recordingTranscript').props
      .accessibilityLabel,
  ).toMatch(/음성 통화에서는 쓰지 않아요\.$/);
  // Heart rate is read through the health record row, not a row of its own.
  expect(screen.queryByTestId('settings-ai-tool-heartRate')).toBeNull();
  expect(
    within(screen.getByTestId('settings-ai-tools-group-health')).getAllByTestId(
      toolRowId,
    ),
  ).toHaveLength(1);
  expect(rowLabels.join(' ')).not.toMatch(/아직/);
});

test('renders no internal tool identifiers', async () => {
  await render(<SettingsAiToolsRoute />);
  const page = screen.getByTestId('settings-ai-tools');
  for (const id of [
    'local-',
    'artifact-',
    'remember-',
    'save-',
    'public-web-search',
    'europe-pmc',
  ])
    expect(page).not.toHaveTextContent(new RegExp(id));
});
