import { bindImageInputPort, boundImageInputPort } from '@orot/model-runtime';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import type { RagConversationRunOptions } from '../../../ragConversation/service';
import { conversationReceiptSelection } from '../conversationReceiptSelection';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../testSupport/featureServiceFixtures';
import { resolveSelectedAiProvider } from '../provider';
import { setupPhotoSend } from '../testSupport/directPhotoSendFixture';
import {
  addMeal,
  runVisit,
  sentImages,
} from '../testSupport/visitConversationEvidenceFixture';

// Screen progress callbacks wrap the text provider. They must neither erase
// the selected image adapter nor transfer it to another selection.
test.each(['daily_report', 'visit_questions', 'possibilities'] as const)(
  'an observed %s run keeps the selected image port and its owner',
  async kind => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [firstJPEG]);
      const selected = conversationReceiptSelection(f.selected, {
        onExecutionState: jest.fn(),
        onProviderReceipt: jest.fn(),
        onProviderExecution: jest.fn(),
      });
      expect(selected.provider).not.toBe(f.selected.provider);
      const target = { kind, mode: 'new' } as const;
      await f.run({ selected, target });
      expect(sentImages(f)).toEqual([[decoded(firstJPEG)]]);
      expect(f.publish.mock.calls[0]![0]).toBe('손등의 붉은 부위');
      // A copy of a wrapper has no identity binding.
      await f.run({ selected: { ...selected }, target });
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
      expect(f.read).toHaveBeenCalledTimes(1);
    } finally {
      f.close();
    }
  },
);

test.each(['owner', 'durable owner', 'grant', 'port'] as const)(
  'retiring the observed %s while reading stops dispatch',
  async cause => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [firstJPEG]);
      let live = true;
      const selected = conversationReceiptSelection(f.selected, {
        expectedConversationModel: {
          ...f.selected.selection,
          isCurrent: () => live || cause !== 'owner',
          isDurablyCurrent: async () => live || cause !== 'durable owner',
        },
      });
      f.read.mockImplementationOnce(async () => {
        live = false;
        if (cause === 'grant') await f.settings.authority.revoke();
        if (cause === 'port') {
          const { provider } = f.selected;
          bindImageInputPort(provider, boundImageInputPort(provider)!);
        }
        return [firstJPEG];
      });
      expect(await f.run({ selected })).toBe(false);
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(f.publish).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('a Visit meal tool loses its publication proof when the meal grant is revoked', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('meal');
    await addMeal(f);
    const { items, conversation } = await runVisit(f);
    expect(items[0]?.content).toContain('김치찌개');
    expect(conversation.current()).toBe(true);
    await f.settings.authority.revoke();
    expect(conversation.current()).toBe(false);
  } finally {
    f.close();
  }
});

// Saved Conversation text models lack the catalog's image capability. Exercise
// the service entry, progress wrapper and report guard together.
test.each([
  'shortcut',
  'typed',
  'ordinary',
  'changed model',
  'changed recipient',
  'text consent only',
  'catalog unavailable',
] as const)(
  'Conversation uses only the same selected image model for a routed report (%s)',
  async entry => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve(entry === 'text consent only' ? 'text' : 'analysis');
      await f.add(
        '1',
        [firstJPEG],
        1,
        new Date(Date.now() - 60_000).toISOString(),
      );
      const text = setupPhotoSend({
        modelId: f.selected.modelId,
        supportsPhoto: false,
      });
      const changed = setupPhotoSend({ modelId: 'gpt-6.2-astra' });
      const resolve = jest
        .mocked(resolveSelectedAiProvider)
        .mockImplementation(async (_options, _display, purpose) => {
          // The report wrapper keeps the ordinary text choice for this adapter;
          // the separate image-catalog read below can still be unavailable.
          if (
            purpose === 'conversation-text' ||
            (typeof purpose === 'object' &&
              purpose.basePurpose === 'conversation-text')
          )
            return text.input.selected;
          if (entry === 'changed model') return changed.input.selected;
          if (entry === 'changed recipient')
            return { ...f.selected, recipient: 'different recipient' };
          if (entry === 'catalog unavailable') return { status: 'unavailable' };
          return f.selected;
        });
      resolve.mockClear();
      const runner = jest.fn(async (_options: RagConversationRunOptions) => ({
        status: 'answer' as const,
        answer: '합성 답변',
        citations: [],
      }));
      const service = createAiFeatureServices(
        { authorize: async () => 'authorized' },
        {
          loadLocalData: async () => localData([]).data,
          ragRunner: runner as never,
        },
      );
      const ordinary = entry === 'ordinary';
      const outcome = await service.sendRagMessage(
        '기록을 확인해 주세요.',
        [],
        f.photo.controller.signal,
        {
          inputOrigin: entry === 'typed' || ordinary ? 'composer' : 'shortcut',
          suppressContextualOpening: true,
          onProviderReceipt: jest.fn(),
        },
        {
          intent: ordinary ? 'conversation' : 'possibilities',
          entryKey: 'current',
          ...(entry === 'typed' ? { typedPossibilityReport: true } : {}),
        },
      );
      expect(outcome.status).toBe('answer');
      expect(runner).toHaveBeenCalledTimes(1);
      const used = entry === 'typed' || entry === 'shortcut';
      expect(sentImages(f)).toEqual(used ? [[decoded(firstJPEG)]] : []);
      expect(f.read).toHaveBeenCalledTimes(used ? 1 : 0);
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
      expect(changed.startPhotoResponse).not.toHaveBeenCalled();
      expect(text.startPhotoResponse).not.toHaveBeenCalled();
      const lines = runner.mock.calls[0]![0].conversationPhotoContext;
      if (used) expect(lines?.[0]).toContain('손등의 붉은 부위');
      else expect(lines).toBeUndefined();
      if (entry === 'catalog unavailable')
        expect(resolve.mock.calls.map(([, , purpose]) => purpose)).toEqual([
          expect.objectContaining({
            kind: 'report',
            basePurpose: 'conversation-text',
          }),
          undefined,
        ]);
      if (ordinary) expect(resolve).toHaveBeenCalledTimes(1);
    } finally {
      f.close();
    }
  },
);
