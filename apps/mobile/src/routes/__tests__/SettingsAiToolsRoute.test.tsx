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
  expect(screen.getByTestId('settings-ai-tools-live-gap')).toHaveTextContent(
    /음성 통화에서는 저장 도구 8개를 아직 쓸 수 없어요/,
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
    '건강 기록 확인. 건강 앱에서 가져온 측정값과 기록을 기간별로 확인해요. 글 대화: 사용 가능. 음성 통화: 사용 가능.',
  );
  expect(
    screen.getByTestId('settings-ai-tool-web').props.accessibilityLabel,
  ).toMatch(/글 대화: 검색 동의 시\. 음성 통화: 검색 동의 시\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-statedMemory').props
      .accessibilityLabel,
  ).toMatch(/글 대화: 사용 가능\. 음성 통화: 준비 중\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-answer').props.accessibilityLabel,
  ).toMatch(/음성 통화: 글 대화에서만\.$/);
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
