import '../../../test-support/mocks/bottomSafeArea';
import { render } from '@testing-library/react-native';
import ProviderSelectionConfirmation from '../../providers/selection/ProviderSelectionConfirmation';
import { ProviderSelectionFooter } from '../../providers/selection/ProviderSelectionFooter';
import { APPLE_PCC_PROVIDER_ID } from '../../providers/selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../../providers/selection/types';

function makeOption(
  providerId: string,
  displayName: string,
  privacyBoundary: 'on-device' | 'selected-context-remote',
  recipient?: string,
): ProviderSelectionOption {
  return {
    provider: { id: providerId },
    modelId: `${providerId}-model`,
    displayName,
    privacyBoundary,
    recipient,
    availability: { status: 'available' },
  } as unknown as ProviderSelectionOption;
}

test('neutralizes unselected remote footer and preserves actual recipients across account switches', async () => {
  const view = await render(
    <ProviderSelectionFooter
      featureLayout={false}
      inlineConsent
      message="선택한 AI 없음"
      onCancel={jest.fn()}
      onConfirm={jest.fn()}
      option={null}
      registerActions={false}
      remoteAvailable
      resolution={null}
      saveError={false}
      saving={false}
    />,
  );
  expect(view.getByTestId('provider-selection-footer')).not.toHaveTextContent(
    /OpenAI|ChatGPT/,
  );
  await view.unmount();

  const cases: ReadonlyArray<{
    readonly option: ProviderSelectionOption;
    readonly expected: RegExp;
    readonly forbidden?: RegExp;
  }> = [
    {
      option: makeOption('apple-foundation', 'Apple Intelligence', 'on-device'),
      expected: /이 기기/,
      forbidden: /OpenAI/,
    },
    {
      option: makeOption(
        APPLE_PCC_PROVIDER_ID,
        'Apple Intelligence (PCC)',
        'selected-context-remote',
      ),
      expected: /Private Cloud Compute/,
      forbidden: /OpenAI/,
    },
    {
      option: makeOption(
        'anthropic-api',
        'Claude Synthetic',
        'selected-context-remote',
      ),
      expected: /Anthropic/,
      forbidden: /OpenAI/,
    },
    {
      option: makeOption(
        'gemini-api',
        'Gemini Synthetic',
        'selected-context-remote',
      ),
      expected: /Google Cloud API/,
      forbidden: /OpenAI/,
    },
    {
      option: makeOption(
        'chatgpt-plan:synthetic',
        'GPT Synthetic',
        'selected-context-remote',
      ),
      expected: /OpenAI/,
    },
    {
      option: makeOption(
        'custom-remote-synthetic',
        'Custom Synthetic',
        'selected-context-remote',
      ),
      expected: /선택한 AI 서비스/,
      forbidden: /OpenAI/,
    },
  ];

  for (const item of cases) {
    const rendered = await render(
      <ProviderSelectionConfirmation
        blockedMessage={null}
        canConfirm
        onCancel={jest.fn()}
        onConfirm={jest.fn()}
        option={item.option}
        saving={false}
      />,
    );
    const copy = rendered.getByTestId(
      'provider-selection-confirmation-privacy',
    );
    expect(copy).toHaveTextContent(item.expected);
    if (item.forbidden) expect(copy).not.toHaveTextContent(item.forbidden);
    await rendered.unmount();
  }
});
