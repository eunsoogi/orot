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
  const gap = screen.getByTestId('settings-ai-tools-live-gap');
  expect(gap).toHaveTextContent(
    '음성 통화에서는 도구 11개를 쓰지 않아요. 도구마다 필요한 조건은 아래 목록에 있어요.',
  );
  // A gap names what the request lacks; it carries no promise of change.
  expect(gap).not.toHaveTextContent(/아직|준비 중|글 대화에서만/);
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
  ).toMatch(/글 대화: 지원\. 음성 통화: 확정된 요청 필요\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-visitQuestions').props
      .accessibilityLabel,
  ).toBe(
    '진료 질문 기억. 방금 본 진료 질문을 기억으로 저장해요. 글 대화: 지원. 음성 통화: 확정된 요청 필요.',
  );
  // Every Live gap names its declared precondition: nine saves need a
  // finalized request, and two reads need a recording or heart-rate step.
  const rowLabels = screen
    .getAllByTestId(/^settings-ai-tool-/)
    .map(row => row.props.accessibilityLabel as string);
  expect(
    rowLabels.filter(label => /음성 통화: 확정된 요청 필요\.$/.test(label)),
  ).toHaveLength(9);
  expect(
    screen.getByTestId('settings-ai-tool-recordingTranscript').props
      .accessibilityLabel,
  ).toMatch(/음성 통화: 녹음을 묻는 요청 필요\.$/);
  expect(
    screen.getByTestId('settings-ai-tool-heartRate').props.accessibilityLabel,
  ).toMatch(/음성 통화: 심박수 확인 단계 필요\.$/);
  expect(rowLabels.join(' ')).not.toMatch(/아직|준비 중|글 대화에서만/);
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
