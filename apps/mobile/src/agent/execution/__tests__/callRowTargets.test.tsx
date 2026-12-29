import { render, screen } from '@testing-library/react-native';
import { layoutScreen } from '../../../layout/testSupport/measuredLayout';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { openDisclosureRows } from '../testSupport/openDisclosureRows';
import { voiceToolsConsent } from '../testSupport/tallestConsent';

jest.mock('react-native-safe-area-context', () =>
  require('../../../../test-support/safeAreaMock').safeAreaMock(),
);

const audio = '통화 음성과 대화는 OpenAI Live API(gpt-live-1.1)에 보내요';
const kinds =
  '통화 중 질문과 대화, 선택한 건강 기록, 진료 예약과 기록, 기억 등';
/** The windows that must fit, without the lane of the Duo rail. */
const windows = [
  [393, 852],
  [796, 760],
  [382, 678],
] as const;
const row = () => screen.getByTestId('inference-disclosure-group-conversation');

test.each([
  ['gpt-6-luna', 'GPT-6-Luna'],
  ['gpt-6-sol', 'gpt-6-sol'],
] as const)(
  'the call line names who receives the audio and who the records with %s',
  async (backend, shown) => {
    const summary = await voiceToolsConsent(backend);
    await render(
      <InferenceDisclosureSheet summary={summary} onDecision={jest.fn()} />,
    );
    // The top writes the tool model in the same way.
    expect(screen.getByText(shown)).toBeTruthy();
    const records = `${kinds}은 ${shown}에 보내요`;
    const line = `${audio}\n${records}`;
    expect(screen.getByText(line).props.numberOfLines).toBeUndefined();
    expect(row().props.accessibilityLabel).toBe(
      `대화와 기록, ${audio}. ${records}`,
    );
    for (const [width, height] of windows) {
      const { drawn } = layoutScreen({ width, height, fontScale: 1 }).find(
        ({ text }) => text === line,
      )!;
      expect(drawn!.height / drawn!.lineHeight).toBeLessThanOrEqual(4);
    }
    // The full texts under the row keep their words.
    await openDisclosureRows();
    for (const { text } of summary.paragraphs)
      for (const paragraph of text.split('\n'))
        expect(screen.getByText(paragraph)).toBeTruthy();
    expect(
      screen.getByText(
        'OpenAI Live API의 gpt-live-1.1에는 음성 대화 중 말한 소리와 이 통화의 대화만 보냅니다.',
      ),
    ).toBeTruthy();
  },
);

test('without the call audio the line names no other recipient', async () => {
  await render(
    <InferenceDisclosureSheet
      summary={await voiceToolsConsent('gpt-6-luna', false)}
      onDecision={jest.fn()}
    />,
  );
  expect(screen.getByText(kinds)).toBeTruthy();
  expect(row().props.accessibilityLabel).toBe(`대화와 기록, ${kinds}`);
});
