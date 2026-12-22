import { voiceCallToolRequest } from '../../../voiceConversation/liveConversationToolPolicy';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import {
  liveRequests,
  voiceOfferSnapshot,
} from '../testSupport/conversationToolOfferProbe';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { isLiveSaveTool } from '../../../voiceConversation/liveSaveCatalog';
import { conversationToolPreconditions } from '../../../conversationTools/conversationToolPreconditions';
import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  composer,
  textRequests,
  yes,
} from '../testSupport/conversationToolOfferRequests';

const declared = Object.values(conversationToolDeclarations);

test.each(Object.entries(textRequests))(
  '%s lists the whole offer on its first turn',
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
      // OCR text is not the user's own statement.
      expect(result.results[ids.statedMemory]).toEqual({
        status: 'nothing_to_act_on',
        reason: 'no_health_statement_to_save',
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
  expect(current.bound).toEqual(unbound.bound);
  expect(current.results[ids.ordinaryMemory]).toEqual({
    status: 'nothing_to_act_on',
    reason: 'no_user_statement_to_save',
  });
});

test.each(Object.entries(liveRequests))(
  '%s registers and binds exactly the consented offer',
  (_, input) => {
    const { registered, bound } = voiceOfferSnapshot(input);
    const offer = offerConversationTools(voiceCallToolRequest(input.search));
    // A call lists its searches last, after the saves.
    expect([...registered].sort()).toEqual([...offer.offered].sort());
    // The read invocation never binds a save; each save has its own turn.
    expect(bound).toEqual(offer.offered.filter(id => !isLiveSaveTool(id)));
    expect(
      [...registered, ...offer.excluded.map(item => item.id)].sort(),
    ).toEqual(declared.map(tool => tool.id).sort());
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
  for (const id of [ids.ordinaryMemory, ids.visitQuestions]) {
    expect(result.actions).not.toContain(id);
    expect(result.results[id]).toMatchObject({ status: 'nothing_to_act_on' });
  }
  expect([...result.offer.offered].sort()).toEqual(
    [...result.nativeIds].sort(),
  );
});
