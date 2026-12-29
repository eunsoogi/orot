import '../../../../test-support/mocks/safeArea';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import * as reactNative from 'react-native';
import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../testSupport/consentSheet';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import type { SelectedFileTransfer } from '../selectedFileConsentScope';
import { disclosureFor } from '../modelSettingsDisclosure';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { APPLE_PCC_PROVIDER_ID } from '../../../providers/selection/privateCloudCompute';

const providers: ReadonlyArray<{
  readonly label: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly displayName: string;
  readonly selectedFile: SelectedFileTransfer;
}> = [
  {
    label: 'Anthropic API',
    providerId: 'anthropic-api',
    modelId: 'claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    selectedFile: 'original',
  },
  {
    label: 'OpenAI API',
    providerId: 'openai-api-decisions',
    modelId: 'gpt-5',
    displayName: 'GPT-5',
    selectedFile: 'extracted_text',
  },
  {
    label: 'Google Gemini',
    providerId: 'gemini-api',
    modelId: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    selectedFile: 'original',
  },
  {
    label: 'ChatGPT/Codex',
    providerId: 'chatgpt-plan:acct-synthetic',
    modelId: 'gpt-5-codex',
    displayName: 'GPT-5 Codex',
    selectedFile: 'extracted_text',
  },
  {
    label: 'Apple Intelligence / PCC',
    providerId: APPLE_PCC_PROVIDER_ID,
    modelId: 'apple-pcc-foundation',
    displayName: 'Apple Intelligence (PCC)',
    selectedFile: 'extracted_text',
  },
];

function optionFor(item: (typeof providers)[number]): ProviderSelectionOption {
  return {
    provider: { id: item.providerId },
    modelId: item.modelId,
    displayName: item.displayName,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
  } as unknown as ProviderSelectionOption;
}

describe('Unified consent sheet without toggles', () => {
  test.each(providers)(
    '$label renders zero toggles, uses "동의", and names the PDF/TXT transfer in the full view',
    async item => {
      const summary = disclosureFor(
        'conversation',
        optionFor(item),
        { web: false, medical: true },
        undefined,
        true,
        {
          directPhoto: true,
          analysisPhotos: true,
          selectedFile: item.selectedFile,
        },
      );
      expect(summary).not.toBeNull();
      const onDecision = jest.fn();
      const view = await render(
        <InferenceDisclosureSheet summary={summary!} onDecision={onDecision} />,
      );
      try {
        expect(view.queryAllByRole('switch')).toHaveLength(0);
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        expect(view.queryByTestId('settings-selected-file-consent')).toBeNull();

        const sheet = view.getByTestId('inference-disclosure-sheet');
        expect(sheet).toHaveProp('accessibilityViewIsModal', true);

        const allow = view.getByTestId('inference-disclosure-allow');
        expect(allow).toHaveProp('accessibilityLabel', '동의');

        await openDisclosureFullText();
        const scope = view.getByTestId('inference-disclosure-scope');
        expect(scope).not.toHaveTextContent(/사진 전송과는 별도로 허용해요/);
        // Exactly what this model receives, and that it can be sent repeatedly.
        const to = `(${item.displayName})로 전송돼요.`;
        const information = summary!.information;
        const copy =
          item.selectedFile === 'original'
            ? [
                '선택한 PDF 또는 UTF-8 TXT 파일 원본과 입력한 질문이 ',
                `${to} 한 질문에 답하는 동안 원본이 여러 번 전송될 수 있어요.`,
              ]
            : [
                '선택한 PDF 또는 UTF-8 TXT 파일에서 이 기기가 뽑은 본문과 입력한 질문이 ',
                `${to} 파일 원본은 보내지 않아요. 한 질문에 답하는 동안 본문이 여러 번 전송될 수 있어요.`,
              ];
        for (const sentence of copy) {
          expect(information).toContain(sentence);
          expect(scope).toHaveTextContent(sentence, { exact: false });
        }

        await agreeOnDisclosureSheet();
        expect(onDecision).toHaveBeenCalledWith(true);

        onDecision.mockClear();
        await fireEvent.press(view.getByTestId('inference-disclosure-cancel'));
        expect(onDecision).toHaveBeenCalledWith(false);
      } finally {
        await view.unmount();
      }
    },
  );

  test.each(['light', 'dark'] as const)(
    'preserves unified consent display across %s appearance and AppState background return',
    async scheme => {
      const schemeSpy = jest
        .spyOn(reactNative, 'useColorScheme')
        .mockReturnValue(scheme);
      let listener: ((next: AppStateStatus) => void) | undefined;
      const appStateSpy = jest
        .spyOn(AppState, 'addEventListener')
        .mockImplementation((_type, handler) => {
          listener = handler as (next: AppStateStatus) => void;
          return { remove: jest.fn() };
        });

      const summary = disclosureFor(
        'conversation',
        optionFor(providers[0]!),
        { web: false, medical: true },
        undefined,
        true,
        { directPhoto: true, analysisPhotos: true, selectedFile: 'original' },
      )!;
      const view = await render(
        <InferenceDisclosureSheet summary={summary} onDecision={jest.fn()} />,
      );
      try {
        await openDisclosureFullText();
        const beforeScope = view.getByTestId('inference-disclosure-scope');
        expect(beforeScope).toHaveTextContent(
          /선택한 PDF 또는 UTF-8 TXT 파일 원본과 입력한 질문/,
        );
        expect(view.queryAllByRole('switch')).toHaveLength(0);

        await act(async () => {
          listener?.('inactive');
          listener?.('background');
          listener?.('active');
        });

        // Background/foreground transitions must preserve the rendered disclosure copy and zero-toggle state.
        expect(view.getByTestId('inference-disclosure-recipient')).toBeTruthy();
        expect(
          view.getByTestId('inference-disclosure-scope'),
        ).toHaveTextContent(
          /선택한 PDF 또는 UTF-8 TXT 파일 원본과 입력한 질문/,
        );
        expect(view.getByTestId('inference-disclosure-allow')).toHaveProp(
          'accessibilityLabel',
          '동의',
        );
        expect(view.queryAllByRole('switch')).toHaveLength(0);
      } finally {
        await view.unmount();
        schemeSpy.mockRestore();
        appStateSpy.mockRestore();
      }
    },
  );
});
