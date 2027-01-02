import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import { contrastRatio } from '../../../test-support/contrastRatio';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import {
  expectTextGrowsUncut,
  renderedTexts,
  type RenderedNode,
} from '../../../test-support/renderedText';
import { appColorPalettes, appColors } from '../../layout/appColors';
import {
  ICLOUD_RESTORE_GUIDE_URL,
  StartupStoredDataRecoveryScreen,
} from '../StartupStoredDataRecoveryScreen';
import { storedDataRecoveryStyles } from '../storedDataRecoveryStyles';

jest.mock('../../storage/storedRecordsSeenDate', () => ({
  readStoredRecordsSeenDate: jest.fn(async () => new Date(2026, 11, 7)),
}));
jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0),
);

const transitions = installDisplayTransitions();
const lastSeen =
  '이 iPhone에 기록이 있는 것을 마지막으로 확인한 날은 2026년 12월 7일이에요. 이날 이후에 만든 백업은 기록이 사라진 뒤의 것일 수 있어요.';
const steps = [
  '1. 마지막 백업 시각 확인',
  '설정 > 사용자 이름 > iCloud > iCloud 백업에서 마지막으로 성공한 백업 시각을 확인해 주세요. 기록이 사라지기 전 시각이어야 그 백업에 기록이 들어 있어요.',
  lastSeen,
  '2. iCloud 기기 백업으로 iPhone 복원',
  'iPhone 전체를 iCloud 기기 백업으로 되돌리는 방법이에요. iPhone을 지운 뒤 처음 설정 화면에서 iCloud 백업을 골라야 하고, iPhone 전체가 그 백업 시점으로 돌아가요. 자세한 방법은 Apple 안내를 확인해 주세요.',
  'Apple 복원 안내 열기',
  'iPhone 전체를 복원하기 전에는 오롯을 삭제하거나 iCloud 백업을 삭제하지 마세요. iPhone 지우기는 복원을 시작할 때만 해 주세요.',
  '다시 확인',
];

// The literal copy, so a wording change has to be a decision.
const expected = {
  'key-missing': {
    texts: [
      '저장된 기록을 열 수 없어요',
      '기록을 여는 암호 키가 이 iPhone에 없어요. 기존 기록을 지키려고 새 기록을 만들지 않았어요.',
      '다른 iPhone에서 옮겨 왔다면',
      "이전 iPhone을 지우지 마세요. iCloud 기기 백업으로는 암호 키가 새 iPhone으로 옮겨지지 않아요. 이전 iPhone에서 오롯을 열어 기록이 보이는지 확인한 뒤, Mac이나 PC에 연결해 '로컬 백업 암호화'를 켜고 백업해 주세요. 그 백업을 이 iPhone에 복원하면 이 iPhone의 내용이 백업 내용으로 바뀌어요.",
      '이 iPhone에서 만든 백업이 있다면',
      '이 iPhone에서 기록이 열리던 때 만든 iCloud 기기 백업이 있다면, 그 백업으로 iPhone 전체를 복원해 볼 수 있어요.',
      lastSeen,
      'Apple 복원 안내 열기',
      '기록을 다시 확인하기 전에는 이전 iPhone과 오롯, 백업을 지우지 마세요.',
      '다시 확인',
      '복원할 백업이 없다면',
      '기록 없이 새로 시작',
    ],
    headers: [0, 2, 4, 10],
  },
  partial: {
    texts: [
      '기록 파일 일부만 남아 있어요',
      '기록 파일 중 일부가 없어 기록을 열 수 없어요. 기존 기록을 지키려고 새 기록을 만들지 않았어요. 이 iPhone에서 기록이 사라지기 전에 만든 iCloud 기기 백업이 있다면, 그 백업으로 iPhone 전체를 복원해 볼 수 있어요.',
      ...steps,
    ],
    headers: [0, 2, 5],
  },
  'file-missing': {
    texts: [
      '저장된 기록을 찾을 수 없어요',
      '이 iPhone의 오롯 저장 공간이 비어 있어요. 기록과 녹음 파일이 없지만, 기록을 여는 암호 키는 그대로 남아 있어요. 기록이 사라지기 전에 만든 iCloud 백업이 있다면 복원으로 되찾을 수 있어요.',
      ...steps,
      '복원할 백업이 없다면',
      '기록 없이 새로 시작',
    ],
    headers: [0, 2, 5, 10],
  },
};

const shown = () => renderedTexts(screen.toJSON() as RenderedNode);

test.each(['key-missing', 'partial', 'file-missing'] as const)(
  'a %s store shows its guidance in reading order, with headings, and never cuts text',
  async reason => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const onCheckAgain = jest.fn();
    await render(
      <StartupStoredDataRecoveryScreen
        reason={reason}
        code="c"
        onCheckAgain={onCheckAgain}
        onStartFresh={jest.fn()}
      />,
    );
    await screen.findByText(lastSeen);
    const { texts, headers } = expected[reason];
    const nodes = shown();
    expect(nodes.map(node => node.text)).toEqual([...texts, '오류 코드: c']);
    expect(
      nodes
        .filter(node => node.props.accessibilityRole === 'header')
        .map(node => node.text),
    ).toEqual(headers.map(index => texts[index]));
    nodes.forEach(expectTextGrowsUncut);
    // Longer text scrolls instead of leaving the screen.
    expect(screen.getByTestId('startup-stored-data-recovery').type).toBe(
      'RCTScrollView',
    );

    await transitions(() =>
      expect(shown().map(node => node.text)).toEqual([
        ...texts,
        '오류 코드: c',
      ]),
    );

    await fireEvent.press(
      screen.getByTestId('startup-stored-data-restore-guide'),
    );
    expect(open).toHaveBeenCalledWith(ICLOUD_RESTORE_GUIDE_URL);
    expect(onCheckAgain).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('startup-stored-data-check'));
    expect(onCheckAgain).toHaveBeenCalledTimes(1);
  },
);

test.each([
  [
    'key-missing',
    '빈 기록으로 새로 시작해요. 이 선택은 취소할 수 없어요. 이 iPhone에 남아 있는 기록 파일이 있다면 지우지 않고 따로 보관해요. 이전 iPhone의 기록은 옮겨지지 않으니, 기록이 필요하다면 이전 iPhone을 지우지 마세요. 나중에 암호화한 컴퓨터 백업으로 이 iPhone을 복원하면 그 백업 시점의 내용으로 바뀌고, 새로 시작한 뒤 남긴 기록은 사라져요.',
  ],
  [
    'file-missing',
    '빈 기록으로 새로 시작해요. 이 선택은 취소할 수 없어요. 암호 키는 그대로 두어서, 기록이 들어 있는 iCloud 백업으로 iPhone을 복원하면 그 시점의 기록을 다시 열 수 있어요. 대신 새로 시작한 뒤 남긴 기록은 복원하면 사라져요.',
  ],
] as const)(
  'starting fresh from a %s store asks in the system alert with its own text',
  async (reason, body) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear();
    const onStartFresh = jest.fn(async () => {});
    await render(
      <StartupStoredDataRecoveryScreen
        reason={reason}
        code="c"
        onCheckAgain={jest.fn()}
        onStartFresh={onStartFresh}
      />,
    );
    // VoiceOver reads the button by its title, under its own heading.
    await fireEvent.press(
      screen.getByRole('button', { name: '기록 없이 새로 시작' }),
    );
    // The system alert is read by VoiceOver and scrolls long text itself.
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(
      '기록 없이 새로 시작할까요?',
      body,
      [
        { text: '취소', style: 'cancel' },
        {
          text: '새로 시작하기',
          style: 'destructive',
          onPress: expect.any(Function),
        },
      ],
      { cancelable: false },
    );
    expect(onStartFresh).not.toHaveBeenCalled();
  },
);

test('guidance and warning keep 4.5:1 contrast in light and dark', () => {
  expect(storedDataRecoveryStyles.body.color).toBe(appColors.secondary);
  expect(storedDataRecoveryStyles.warning.color).toBe(appColors.warning);
  expect(storedDataRecoveryStyles.warningBox.backgroundColor).toBe(
    appColors.warningSurface,
  );
  for (const palette of Object.values(appColorPalettes))
    for (const [text, background] of [
      [palette.text, palette.background],
      [palette.secondary, palette.background],
      [palette.warning, palette.warningSurface],
    ] as const)
      expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
});

test('records are not checked again while a fresh start is moving files', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let finish!: () => void;
  const onCheckAgain = jest.fn();
  await render(
    <StartupStoredDataRecoveryScreen
      reason="key-missing"
      code="c"
      onCheckAgain={onCheckAgain}
      onStartFresh={() => new Promise<void>(resolve => (finish = resolve))}
    />,
  );
  const check = () =>
    fireEvent.press(screen.getByTestId('startup-stored-data-check'));
  await fireEvent.press(screen.getByTestId('startup-stored-data-start'));
  await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.());
  await check();
  expect(onCheckAgain).not.toHaveBeenCalled();
  await act(async () => finish());
  await check();
  expect(onCheckAgain).toHaveBeenCalledTimes(1);
  alert.mockRestore();
});
