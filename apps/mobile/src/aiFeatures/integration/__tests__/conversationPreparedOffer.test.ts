import { voiceCallToolRequest } from '../../../voiceConversation/liveConversationToolPolicy';
import { liveCommonCatalog } from '../../../voiceConversation/liveConversationReadCatalog';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import {
  liveRequests,
  voiceOfferSnapshot,
} from '../testSupport/conversationToolOfferProbe';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { generatedSaveDeclaration } from '../../../conversationTools/generatedSaveDeclarations';
import { conversationToolPreconditions } from '../../../conversationTools/conversationToolPreconditions';
import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  composer,
  textRequests,
  yes,
} from '../testSupport/conversationToolOfferRequests';

const declared = Object.values(conversationToolDeclarations);

test.each(Object.entries(textRequests))(
  '%s matches the first prepared tool list in both directions',
  async (name, request) => {
    const result = await prepareTextOffer(request);
    const { offer } = result;
    expect(result.nativeIds).toEqual(result.ids);
    expect([...result.ids].sort()).toEqual([...offer.offered].sort());
    const excluded = offer.excluded.map(item => item.id);
    expect([...result.ids, ...excluded].sort()).toEqual(
      declared.map(item => item.id).sort(),
    );
    for (const item of offer.excluded) {
      expect(item.reason).toBe(
        conversationToolPreconditions[item.precondition],
      );
    }
    if (name === 'composer photo') {
      expect(result.photoBound).toBe(true);
      expect(result.actions).toEqual([]);
      expect(offer.excluded).toContainEqual({
        id: ids.statedMemory,
        precondition: 'health-history-to-save',
        reason: 'request-lacks-target',
      });
    }
  },
);

test('offers the same period choices for local and remote text, preserving the photo contract', async () => {
  for (const input of [
    textRequests['composer plain'],
    { observer: composer(), remote: true },
  ]) {
    const { nativeHealthSchema } = await prepareTextOffer(input);
    expect(nativeHealthSchema?.properties).toHaveProperty('period.anyOf', [
      expect.objectContaining({ required: ['mode', 'recent'] }),
      expect.objectContaining({ required: ['mode', 'fixedDates'] }),
    ]);
    expect(nativeHealthSchema?.properties).not.toHaveProperty('days');
    expect(nativeHealthSchema?.properties).not.toHaveProperty('window');
  }
  const photo = await prepareTextOffer(textRequests['composer photo']);
  expect(photo.nativeHealthSchema?.properties).toHaveProperty('days');
  expect(photo.nativeHealthSchema?.properties).not.toHaveProperty('period');
});

test('a lost binding is re-evaluated once without losing the other saves', async () => {
  const bind = jest.fn(() => undefined);
  const current = await prepareTextOffer({
    observer: composer({
      ordinaryMemorySidecarReady: yes,
      bindOrdinaryMemorySidecar: bind,
    }),
  });
  const unbound = await prepareTextOffer({
    observer: composer({
      ordinaryMemorySidecarReady: () => false,
    }),
  });
  expect(bind).toHaveBeenCalledTimes(1);
  expect(current.ids).toEqual(unbound.ids);
  expect(current.offer.offered).toEqual(unbound.offer.offered);
  expect(current.offer.excluded).toEqual(unbound.offer.excluded);
  expect(current.offer.excluded).toContainEqual({
    id: ids.ordinaryMemory,
    precondition: 'ordinary-memory-to-propose',
    reason: 'request-lacks-target',
  });
});

test.each(Object.entries(liveRequests))(
  '%s registers and binds exactly the consented offer',
  (_, input) => {
    const { registered, bound } = voiceOfferSnapshot(input);
    const { manifest } = liveCommonCatalog(input.policy);
    const offer = offerConversationTools(
      voiceCallToolRequest(input.search, manifest.tools),
    );
    // A call lists its searches last, after the saves.
    expect([...registered].sort()).toEqual([...offer.offered].sort());
    // The read invocation never binds a save; each save has its own turn.
    expect(bound).toEqual(
      offer.offered.filter(id => !generatedSaveDeclaration(id)),
    );
    expect(
      [...registered, ...offer.excluded.map(item => item.id)].sort(),
    ).toEqual(declared.map(tool => tool.id).sort());
    if (input.policy === 'common-tools-v3') {
      expect(offer.excluded).toContainEqual({
        id: ids.records,
        precondition: 'read-consent',
        reason: 'consent-absent',
      });
    }
  },
);

test('retiring the owner during binding also expires its visit admission', async () => {
  let current = true;
  const request = textRequests['composer visit questions on screen'];
  const result = await prepareTextOffer({
    ...request,
    observer: composer({
      ...request.observer,
      templateProposalOwner: {
        ...request.observer.templateProposalOwner!,
        current: () => current,
      },
      bindOrdinaryMemorySidecar() {
        current = false;
        return undefined;
      },
    }),
  });
  expect(current).toBe(false);
  expect(result.ids).not.toContain(ids.ordinaryMemory);
  expect(result.ids).not.toContain(ids.visitQuestions);
  expect([...result.offer.offered].sort()).toEqual(
    [...result.nativeIds].sort(),
  );
});
