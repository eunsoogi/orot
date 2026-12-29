import {
  firstJPEG,
  openPhotoAnalysis,
} from '../testSupport/conversationPhotoAnalysisFixture';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '../../providers/apple';
import { bindAppleImageInput } from '../../providers/apple/imageInput';
import { imageInputPort } from '../../providers/imageInputPort';
import { conversationReceiptSelection } from '../../aiFeatures/integration/conversationReceiptSelection';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';

test.each(['text', 'direct', 'meal'] as const)(
  '%s approval never expands into automatic image use',
  async mode => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve(mode);
      const before = await f.settings.reloaded.read('conversation', 'model');
      // The reopened Settings row holds exactly its own named choice.
      const saved = before?.permissions.flatMap(row => row.dataCategories);
      expect(saved).not.toContain('sent_conversation_image');
      // Meal records are always named; only the switch decides if they are sent.
      expect(saved).toContain('meal_records');
      await f.add('1', [firstJPEG]);
      for (const kind of [
        'daily_report',
        'visit_questions',
        'possibilities',
      ] as const) {
        expect(await f.run({ target: { kind, mode: 'new' } })).toBe(true);
        expect(f.publish).toHaveBeenLastCalledWith('나머지 자료', {
          sources: [],
          omission: expect.stringMatching(/^사진 1장.*권한이 없음/),
        });
      }
      expect(await f.settings.reloaded.read('conversation', 'model')).toEqual(
        before,
      );
      expect(f.read).not.toHaveBeenCalled();
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('no image capability means no file read, provider switch, OCR, prompt or retry', async () => {
  const f = await openPhotoAnalysis({ supportsPhoto: false });
  try {
    await f.add('1', [firstJPEG]);
    expect(await f.run()).toBe(true);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.publish).toHaveBeenCalledWith('나머지 자료', {
      sources: [],
      omission: expect.stringMatching(/지원하지 않음/),
    });
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
    expect(f.photo.input.confirm).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

const retirements = [
  'revoke',
  'account',
  'epoch',
  'change selection',
  'lock',
  'abort',
  'delete',
  'hide then undo',
  'archive replacement',
] as const;
type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
async function retire(f: Fixture, why: (typeof retirements)[number]) {
  switch (why) {
    case 'revoke':
      return f.settings.authority.revoke();
    case 'account':
      return f.settings.credential.begin()();
    case 'epoch':
      return f.settings.setEpoch('epoch-two');
    case 'change selection':
      return providerSelectionStore.save({
        ...f.settings.selection,
        modelId: 'new-model',
      });
    case 'lock':
      return f.state.loseProtection();
    case 'abort':
      return f.photo.controller.abort();
    case 'delete':
      return f.remove('1');
    case 'archive replacement':
      jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
      return;
    case 'hide then undo':
      await f.store.hideSession('owned', 0);
      return f.store.undoHiddenSession('owned', 1);
  }
}

test.each(retirements)(
  '%s during a protected read prevents even the first dispatch',
  async why => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [firstJPEG]);
      f.read.mockImplementationOnce(async () => {
        await retire(f, why);
        return [firstJPEG];
      });
      expect(await f.run()).toBe(false);
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(f.publish).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);
test.each(retirements)(
  '%s after dispatch prevents publication and never retries',
  async why => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [firstJPEG]);
      f.generate.mockImplementationOnce(async () => {
        await retire(f, why);
        return '늦은 결과';
      });
      expect(await f.run()).toBe(false);
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
      expect(f.publish).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('account invalidation inside the adapter closes the final gap before native admission', async () => {
  const f = await openPhotoAnalysis({
    onSubscribe: () => {
      f.settings.credential.begin()();
    },
  });
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    expect(await f.run()).toBe(false);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test.each(['on-device', 'private-cloud-compute'] as const)(
  'the exact %s route stays on its own boundary',
  async route => {
    const apple = appleImageInputFixture({
      reply: async req => ({
        text: JSON.stringify([
          req.jpegBase64s[0] === firstJPEG ? '손등의 붉은 부위' : null,
        ]),
      }),
    });
    const local = route === 'on-device';
    const original = local ? apple.onDevice : apple.privateCloud;
    const provider = local
      ? appleFoundationModelsProvider
      : applePrivateCloudComputeProvider;
    imageInputPort(provider, original.recipient);
    bindAppleImageInput(() => apple.native);
    let current = true;
    const selected = {
      ...original,
      provider,
      option: { ...original.option, provider },
      onDeviceSelectionWitness: {
        isCurrent: () => current,
        subscribe: () => () => {},
      },
    };
    const f = await openPhotoAnalysis({}, selected);
    try {
      await f.add('1', [firstJPEG]);
      if (local) {
        jest.mocked(settingsConsentRepository).mockClear();
        expect(
          await f.run({
            selected: {
              ...original,
              onDeviceSelectionWitness: selected.onDeviceSelectionWitness,
            },
          }),
        ).toBe(true);
        expect(f.read).not.toHaveBeenCalled();
      } else {
        expect(await f.run()).toBe(true);
        expect(f.read).not.toHaveBeenCalled();
        expect(f.publish.mock.calls[0]![1].omission).toContain('권한이 없음');
        await f.approve();
      }
      expect(await f.run()).toBe(true);
      expect(apple.requests).toEqual([
        { route, jpegBase64s: [firstJPEG], prompt: expect.any(String) },
      ]);
      const observed = conversationReceiptSelection(selected, {
        onProviderReceipt: jest.fn(),
      });
      expect(await f.run({ selected: observed })).toBe(true);
      expect(apple.requests).toHaveLength(2);
      expect(apple.requests[1]).toEqual(apple.requests[0]);
      expect(f.publish).toHaveBeenLastCalledWith('손등의 붉은 부위', {
        sources: [
          expect.objectContaining({ label: '대화 사진 · 첨부일 2026-12-07' }),
        ],
      });
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      if (local) {
        expect(settingsConsentRepository).not.toHaveBeenCalled();
        f.read.mockImplementationOnce(async () => {
          current = false;
          return [firstJPEG];
        });
        expect(await f.run({ selected: observed })).toBe(false);
        expect(apple.requests).toHaveLength(2);
      }
    } finally {
      f.close();
    }
  },
);
