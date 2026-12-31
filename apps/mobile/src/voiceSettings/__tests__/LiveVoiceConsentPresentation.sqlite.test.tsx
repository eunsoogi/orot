import '../../../test-support/mocks/safeArea';
import '../testSupport/mockLiveToolConsent';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import {
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../../storage/inferenceConsentStorage';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { voiceSettingsStore } from '../voiceSettingsStore';
import {
  Route,
  covered,
  saveAndAgree,
  mountSaved,
  mockOtherResetOwners,
  expectNoConsentNotice,
  createVoicePresentationFixture,
} from '../testSupport/liveVoiceConsentPresentationFixture';

jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
afterEach(() => jest.restoreAllMocks());

const stored = ({ store }: ReturnType<typeof createVoicePresentationFixture>) =>
  Promise.all([store.read('voice'), store.read('voice-responses')]);

test.each([
  ['external AI', 'gpt-6-sol'],
  ['external AI', 'gpt-6-luna'],
  ['overseas', 'gpt-6-sol'],
] as const)(
  'after a withdrawal of %s for %s the settings say nothing and the next save asks for both consents once',
  async (withdrawn, backend) => {
    const overseas = withdrawn === 'overseas';
    const fixture = createVoicePresentationFixture();
    try {
      const saved = await mountSaved(backend);
      expect((await loadLiveResponsesSettings()).kind).toBe('active');
      const pair = await voiceSettingsStore.loadCommittedVoicePair();
      await saved.unmount();
      const choose = mockOtherResetOwners();
      const kept = await stored(fixture);
      expect(kept).not.toContain(null);
      choose.mockClear();
      await (overseas
        ? withdrawOverseasTransfer()
        : resetInferenceConsentReceipts());
      expect(choose).toHaveBeenCalledTimes(overseas ? 1 : 0);
      expect((await fixture.choices.read()).overseasTransfer).toBe(!overseas);
      // Each one takes only its own consent.
      expect(await stored(fixture)).toEqual(overseas ? kept : [null, null]);
      expect(await voiceSettingsStore.loadCommittedVoicePair()).toEqual(pair);
      const view = await render(<Route backend={backend} />);
      await expectNoConsentNotice();
      expect(await covered(backend)).toBe(false);
      await saveAndAgree();
      await waitFor(async () => expect(await covered(backend)).toBe(true));
      expect(await stored(fixture)).not.toContain(null);
      expect((await fixture.choices.read()).overseasTransfer).toBe(true);
      expect((await loadLiveResponsesSettings()).kind).toBe('active');
      await view.unmount();
    } finally {
      jest.restoreAllMocks();
      fixture.db.close();
    }
  },
);

test('a missing tools consent is never covered, and the settings do not mention it', async () => {
  const fixture = createVoicePresentationFixture();
  try {
    const view = await mountSaved('gpt-6-sol');
    expect(await covered('gpt-6-sol')).toBe(true);
    // Another tool model is another consent.
    expect(await covered('gpt-6-luna')).toBe(false);
    await act(() => fixture.responses.revoke());
    await expectNoConsentNotice();
    expect(await covered('gpt-6-sol')).toBe(false);
    await view.unmount();
  } finally {
    fixture.db.close();
  }
});

test('settings that cannot be read are the only thing the voice section reports', async () => {
  const fixture = createVoicePresentationFixture();
  try {
    const view = await mountSaved('gpt-6-sol');
    await act(() => settingsConsentAuthority('voice').revoke());
    expect(
      await screen.findByText(
        '음성 대화 도구 설정을 확인하지 못했어요. 설정을 닫았다가 다시 열어 주세요.',
      ),
    ).toBeVisible();
    expect(await covered('gpt-6-sol')).toBe(false);
    await view.unmount();
  } finally {
    fixture.db.close();
  }
});

test.each([
  'missing grant',
  'other credential',
  'unreadable authority',
  'corrupted grant',
])(
  'the retained audio mark never counts as a consent with %s',
  async scenario => {
    const fixture = createVoicePresentationFixture();
    try {
      const saved = await mountSaved('gpt-6-sol');
      await saved.unmount();
      await fixture.responses.revoke();
      if (scenario === 'missing grant') await fixture.store.clear();
      if (scenario === 'corrupted grant') {
        await fixture.db.database.execute(
          "UPDATE settings_inference_grants SET grant_json = 'invalid' WHERE slot = 'voice' AND state = 'active'",
        );
        expect(await fixture.store.readReviewGrant('voice', 'model')).toEqual({
          status: 'unreadable',
        });
      }
      if (scenario === 'other credential')
        jest.mocked(settingsConsentCredential).mockResolvedValue({
          epoch: 'd'.repeat(64),
          isCurrent: () => true,
          subscribe: () => () => {},
        });
      if (scenario === 'unreadable authority')
        jest
          .spyOn(settingsConsentAuthority('voice'), 'current')
          .mockRejectedValue(new Error('unreadable'));
      else
        expect(
          await settingsConsentAuthority('voice').current(),
        ).not.toBeNull();
      const view = await render(<Route backend="gpt-6-sol" />);
      await expectNoConsentNotice();
      expect(await covered('gpt-6-sol')).toBe(false);
      await view.unmount();
    } finally {
      jest.restoreAllMocks();
      fixture.db.close();
    }
  },
);

test('without the overseas transfer choice no stored voice consent counts', async () => {
  const fixture = createVoicePresentationFixture();
  try {
    const saved = await mountSaved('gpt-6-sol');
    await saved.unmount();
    await fixture.responses.revoke();
    await fixture.choices.choose({ overseasTransfer: false });
    expect(await fixture.store.read('voice')).not.toBeNull();
    expect(await settingsConsentAuthority('voice').current()).not.toBeNull();
    const view = await render(<Route backend="gpt-6-sol" />);
    await expectNoConsentNotice();
    expect(await covered('gpt-6-sol')).toBe(false);
    await view.unmount();
  } finally {
    fixture.db.close();
  }
});
