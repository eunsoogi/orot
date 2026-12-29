import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { createConversationPhotoImageSend } from '../../aiFeatures/integration/sendConversationPhotoImage';
import { selectedFileTurn } from '../../aiFeatures/integration/testSupport/selectedFileTurnFixture';
import { withRecordings } from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { createDirectPhotoSettingsAuthorization } from '../../ragConversation/conversationDirectPhotoAuthorization';
import { storedOverseasSelection } from '../testSupport/storedOverseasSelection';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

let overseas: ReturnType<typeof storedOverseasSelection>;
beforeEach(() => {
  overseas = storedOverseasSelection();
});
afterEach(() => {
  jest.restoreAllMocks();
  overseas.close();
});

test('an attached photo with a stored consent stays on the device until the row is selected', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('direct');
    const stored = await f.settings.reloaded.read('conversation', 'model');
    expect(stored).not.toBeNull();
    const { signal } = f.photo.controller;
    const send = async () => {
      const proof = await createDirectPhotoSettingsAuthorization()(
        f.selected,
        signal,
      );
      if (!proof) return 'refused';
      const result = await createConversationPhotoImageSend({
        ...f.photo.input,
        isCurrent: proof.current,
        subscribeInvalidation: proof.subscribe,
        confirm: async () => proof.current(),
      })();
      return result.status;
    };
    expect(await send()).toBe('refused');
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    await overseas.choose(true);
    expect(await send()).toBe('answer');
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    expect(await f.settings.reloaded.read('conversation', 'model')).toEqual(
      stored,
    );
  } finally {
    f.close();
  }
});

test.each(['daily_report', 'visit_questions', 'possibilities'] as const)(
  'earlier photos with a stored consent are neither read nor sent until the row is selected: %s',
  async kind => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve('analysis');
      await f.add('1', [firstJPEG]);
      const target = { kind, mode: 'new' } as const;
      expect(await f.run({ target })).toBe(true);
      expect(f.read).not.toHaveBeenCalled();
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
      await overseas.choose(true);
      expect(await f.run({ target })).toBe(true);
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    } finally {
      f.close();
    }
  },
);

// Two services of different companies, which also receive the file differently.
test.each(['cloud taking documents', 'cloud without documents'] as const)(
  'a chosen file with a stored consent is neither read nor sent until the row is selected: %s',
  kind =>
    withRecordings(async data => {
      const turn = selectedFileTurn(kind, data);
      turn.allow();
      await expect(turn.ask('txt')).resolves.toEqual({
        status: 'missing_settings_consent',
      });
      expect(turn.requests).toEqual([]);
      expect(turn.native.consumeVerifiedOriginal).not.toHaveBeenCalled();
      expect(turn.native.consumeVerifiedLocalText).not.toHaveBeenCalled();
      await overseas.choose(true);
      await expect(turn.ask('txt')).resolves.toMatchObject({
        status: 'answer',
      });
      expect(turn.requests.length).toBeGreaterThan(0);
      turn.store.dispose();
    }),
);

test('a file for a model on the device needs neither the row nor a consent', () =>
  withRecordings(async data => {
    const turn = selectedFileTurn('on-device', data);
    await expect(turn.ask('txt')).resolves.toMatchObject({ status: 'answer' });
    turn.store.dispose();
  }));
