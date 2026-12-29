import '../../../test-support/mocks/safeArea';
import '../testSupport/mockLiveToolConsent';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { voiceSettingsStore } from '../voiceSettingsStore';
import {
  Route,
  allow,
  mountSaved,
  mockOtherResetOwners,
  expectAudioNotice,
  audioLabel,
  toolLabel,
  toolBody,
  createVoicePresentationFixture,
} from '../testSupport/liveVoiceConsentPresentationFixture';

jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
afterEach(() => jest.restoreAllMocks());

test.each(['gpt-6-sol', 'gpt-6-luna'] as const)(
  'withdrawal for %s identifies missing voice consent and the existing review restores both grants',
  async backend => {
    const fixture = createVoicePresentationFixture();
    try {
      const saved = await mountSaved(backend);
      expect((await loadLiveResponsesSettings()).kind).toBe('active');
      const pair = await voiceSettingsStore.loadCommittedVoicePair();
      await saved.unmount();
      const choose = mockOtherResetOwners();
      await resetInferenceConsentReceipts();
      expect(choose).toHaveBeenCalledWith({ overseasTransfer: false });
      expect((await fixture.choices.read()).overseasTransfer).toBe(false);
      expect(await fixture.store.read('voice')).toBeNull();
      expect(await fixture.store.read('voice-responses')).toBeNull();
      expect(await voiceSettingsStore.loadCommittedVoicePair()).toEqual(pair);
      const view = await render(<Route backend={backend} />);
      await expectAudioNotice();
      await fireEvent.press(screen.getByTestId('live-tools-review'));
      await allow();
      await waitFor(() =>
        expect(screen.queryByTestId('live-tools-consent-status')).toBeNull(),
      );
      expect(await fixture.store.read('voice')).not.toBeNull();
      expect(await fixture.store.read('voice-responses')).not.toBeNull();
      expect((await fixture.choices.read()).overseasTransfer).toBe(true);
      expect((await loadLiveResponsesSettings()).kind).toBe('active');
      await view.unmount();
    } finally {
      jest.restoreAllMocks();
      fixture.db.close();
    }
  },
);

test('tools-only revocation keeps exact authorized audio wording; later voice revocation retires it', async () => {
  const fixture = createVoicePresentationFixture();
  const display = captureDisplayTransitions();
  try {
    const view = await mountSaved('gpt-6-sol');
    await act(() => fixture.responses.revoke());
    expect(await screen.findByText(toolLabel)).toBeVisible();
    expect(screen.getByText(toolBody)).toBeVisible();
    expect(screen.getByTestId('live-tools-consent-required')).toHaveProp(
      'accessibilityLabel',
      `${toolLabel}. ${toolBody.replace('\n', ' ')}`,
    );
    const notice = screen.getByTestId('live-tools-consent-required');
    await exerciseDisplayTransitions(display, () => {
      expect(screen.getByTestId('live-tools-consent-required')).toBe(notice);
      expect(notice).toHaveProp(
        'accessibilityLabel',
        `${toolLabel}. ${toolBody.replace('\n', ' ')}`,
      );
    });
    await act(() => settingsConsentAuthority('voice').revoke());
    await expectAudioNotice();
    await view.unmount();
  } finally {
    display.restore();
    fixture.db.close();
  }
});

test('unavailable tool authority does not claim audio works when audio consent is absent', async () => {
  const fixture = createVoicePresentationFixture();
  try {
    const view = await mountSaved('gpt-6-sol');
    await act(() => settingsConsentAuthority('voice').revoke());
    expect(
      await screen.findByText(
        '음성 대화 도구 설정을 확인하지 못했어요. 설정을 닫았다가 다시 열어 주세요.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/음성 대화는 도구 없이 쓸 수 있어요/)).toBeNull();
    expect(screen.queryByTestId('live-tools-review')).toBeNull();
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
  'the retained audio mark cannot promise usable audio with %s',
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
      if (scenario === 'missing grant') await expectAudioNotice();
      else {
        expect(
          await screen.findByText(
            '음성 대화 동의 상태를 확인하지 못했어요. 설정을 닫았다가 다시 열어 주세요.',
          ),
        ).toBeVisible();
        expect(screen.queryByText(audioLabel)).toBeNull();
        expect(screen.queryByText(toolBody)).toBeNull();
        expect(screen.getByTestId('live-tools-review')).toBeVisible();
      }
      await view.unmount();
    } finally {
      jest.restoreAllMocks();
      fixture.db.close();
    }
  },
);

test('an unselected overall transfer row never promises audio even with both exact grant markers', async () => {
  const fixture = createVoicePresentationFixture();
  try {
    const saved = await mountSaved('gpt-6-sol');
    await saved.unmount();
    await fixture.responses.revoke();
    await fixture.choices.choose({ overseasTransfer: false });
    expect(await fixture.store.read('voice')).not.toBeNull();
    expect(await settingsConsentAuthority('voice').current()).not.toBeNull();
    const view = await render(<Route backend="gpt-6-sol" />);
    await expectAudioNotice();
    await view.unmount();
  } finally {
    fixture.db.close();
  }
});
