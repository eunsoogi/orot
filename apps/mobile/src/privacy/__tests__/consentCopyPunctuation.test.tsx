import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import InferenceDisclosureSheet from '../../agent/execution/InferenceDisclosureSheet';
import type { SettingsDisclosureSummary } from '../../agent/execution/settingsDisclosureSummary';
import {
  openDisclosureFullText,
  textOnScreen,
} from '../../agent/execution/testSupport/consentSheet';
import {
  literatureConsent,
  tallestConsent,
  voiceToolsConsent,
} from '../../agent/execution/testSupport/tallestConsent';
import { joinDisclosures } from '../../agent/execution/unifiedConsent';
import { t } from '../../i18n';
import { ko } from '../../i18n/ko';
import { SettingsPrivacyPolicyRoute } from '../../routes/SettingsPrivacyPolicyRoute';

jest.mock('../../storage/storedTransferConsent', () => ({
  transferConsentStored: async () => false,
  subscribeTransferConsents: () => () => {},
}));

/** Every dot that Korean text uses to join words. */
const middleDot = /[·・‧•∙⋅ㆍ]/u;

/** What is drawn and what VoiceOver reads instead of it. */
function expectNoMiddleDot() {
  expect(textOnScreen()).not.toMatch(middleDot);
  const spoken: string[] = [];
  JSON.stringify(screen.toJSON(), (key, value) => {
    if (/^accessibility(Label|Hint)$/.test(key)) spoken.push(String(value));
    return value;
  });
  expect(spoken.join('\n')).not.toMatch(middleDot);
}

test('the settings page draws both consents and both full notices without a middle dot', async () => {
  await render(<SettingsPrivacyPolicyRoute />);
  // The whole page is mounted, so this reads the notices to their last section.
  expect(textOnScreen()).toContain('8. 고충 처리와 변경');
  expect(textOnScreen()).toContain('5. 이미 전송된 자료');
  expectNoMiddleDot();
});

const consents: Record<string, () => Promise<SettingsDisclosureSummary>> = {
  'one model': async () => tallestConsent(true),
  'a search': async () => literatureConsent(),
  'voice tools': () => voiceToolsConsent(),
  'several models': async () =>
    joinDisclosures([
      tallestConsent(true),
      await voiceToolsConsent(),
      literatureConsent(),
    ])!,
};
test.each(Object.keys(consents))(
  'the consent sheet for %s has no middle dot on the page or in its full text',
  async name => {
    const summary = await consents[name]!();
    await render(
      <InferenceDisclosureSheet summary={summary} onDecision={jest.fn()} />,
    );
    await screen.findByTestId('inference-disclosure-transfer-checkbox');
    expectNoMiddleDot();
    await openDisclosureFullText();
    if (summary.models)
      expect(textOnScreen()).toContain(
        `${t('disclosureGroup.conversation')}: Google Cloud API`,
      );
    expectNoMiddleDot();
    await fireEvent.press(
      screen.getByTestId('privacy-notice-modal-close-inference-disclosure'),
    );
  },
);

test('no consent text that another state could show has a middle dot', () => {
  const dotted = Object.entries(ko).filter(
    ([key, text]) =>
      /^(unifiedConsent|inferenceDisclosure|disclosureGroup|settings\.externalTransfer|modelSettings\.(consent|liveResponsesConsent)|medicalAppointments\.inferenceDisclosure|ragConversation\.(file|photo)\..*[cC]onsent)/.test(
        key,
      ) && middleDot.test(String(text)),
  );
  expect(dotted).toEqual([]);
});
