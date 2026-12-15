import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import * as catalogModel from '../../aiFeatures/integration/conversationToolCatalog';
import { conversationToolPreconditions } from '../../conversationTools/conversationToolPreconditions';
import { t } from '../../i18n';
import { ko } from '../../i18n/ko';
import { SettingsAiToolsRoute } from '../SettingsAiToolsRoute';
import { SettingsRoute } from '../SettingsRoute';
import { settingsRouteResolverOptions } from '../settingsRouteTestSupport';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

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
  // Counts follow the rows, so removing a row elsewhere keeps this test.
  const catalog = catalogModel.conversationToolCatalog();
  const liveRows = catalog.groups.flatMap(group => group.tools);
  const gap = screen.getByTestId('settings-ai-tools-live-gap');
  expect(gap).toHaveTextContent(
    `도구 ${liveRows.filter(row => row.live === 'pending').length}개는 음성 통화에서도 쓸 수 있도록 준비 중이에요. 지금은 글 대화에서 써요.`,
  );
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
    '건강 기록 확인. 건강 앱에서 가져온 측정값과 기록을 기간별로 확인해요. 글 대화: 지원. 음성 통화: 지원.',
  );
  expect(
    screen.getByTestId('settings-ai-tool-web').props.accessibilityLabel,
  ).toMatch(/글 대화: 검색 동의 시 지원\. 음성 통화: 검색 동의 시 지원\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-statedMemory').props
      .accessibilityLabel,
  ).toMatch(/글 대화: 지원\. 음성 통화: 준비 중\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-answer').props.accessibilityLabel,
  ).toMatch(/음성 통화: 준비 중\.$/);
  // Every tool a voice call is not offered yet reads as being prepared.
  const rowLabels = screen
    .getAllByTestId(/^settings-ai-tool-/)
    .map(row => row.props.accessibilityLabel as string);
  expect(
    rowLabels.filter(label => /음성 통화: 글 대화에서만\.$/.test(label)),
  ).toHaveLength(liveRows.filter(row => row.live === 'text-only').length);
  expect(
    rowLabels.filter(label => /음성 통화: 준비 중\.$/.test(label)),
  ).toHaveLength(liveRows.filter(row => row.live === 'pending').length);
  expect(
    screen.getByTestId('settings-ai-tool-visitQuestions').props
      .accessibilityLabel,
  ).toMatch(/^진료 질문 기억\. .*글 대화: 지원\. 음성 통화: 준비 중\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-recordingTranscript').props
      .accessibilityLabel,
  ).toMatch(/음성 통화: 준비 중\.$/);
  // Heart rate is read through the health record row, not a row of its own.
  expect(screen.queryByTestId('settings-ai-tool-heartRate')).toBeNull();
  expect(
    within(screen.getByTestId('settings-ai-tools-group-health')).getAllByTestId(
      /^settings-ai-tool-/,
    ),
  ).toHaveLength(1);
  expect(rowLabels.join(' ')).not.toMatch(/아직/);
});

test('hides the summary when every displayed tool is available in voice', async () => {
  const groups = catalogModel
    .conversationToolCatalog()
    .groups.map(group => ({
      ...group,
      tools: group.tools.filter(row => row.live === 'available'),
    }))
    .filter(group => group.tools.length);
  const current = jest
    .spyOn(catalogModel, 'conversationToolCatalog')
    .mockReturnValue({
      groups,
      livePending: groups
        .flatMap(group => group.tools)
        .filter(row => row.live === 'pending').length,
    });
  try {
    await render(<SettingsAiToolsRoute />);
    expect(screen.getByTestId('settings-ai-tool-health')).toBeTruthy();
    expect(screen.queryByTestId('settings-ai-tools-live-gap')).toBeNull();
    expect(screen.getByTestId('settings-ai-tools')).not.toHaveTextContent(
      /지금은 글 대화에서 써요/,
    );
  } finally {
    current.mockRestore();
  }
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

test('never shows or speaks a precondition name', async () => {
  await render(<SettingsAiToolsRoute />);
  const page = screen.getByTestId('settings-ai-tools');
  const spoken = screen
    .getAllByTestId(/^settings-ai-tool-/)
    .map(row => String(row.props.accessibilityLabel ?? ''));
  for (const name of Object.keys(conversationToolPreconditions)) {
    expect(page).not.toHaveTextContent(new RegExp(name));
    for (const label of spoken) expect(label).not.toContain(name);
    // No state copy is keyed by a precondition either.
    expect(Object.keys(ko)).not.toContain(`settings.aiTools.state.${name}`);
  }
});
