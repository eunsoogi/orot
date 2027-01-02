import { voiceCallToolRequest } from '../../../voiceConversation/liveConversationToolPolicy';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import {
  liveRequests,
  voiceOfferSnapshot,
} from '../testSupport/conversationToolOfferProbe';
import { conversationToolDeclarations } from '../../../conversationTools/conversationToolDeclarations';
import { isLiveSaveTool } from '../../../voiceConversation/liveSaveCatalog';
import { conversationToolPreconditions } from '../../../conversationTools/conversationToolPreconditions';
import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  composer,
  textRequests,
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
