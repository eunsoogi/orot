import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { conversationToolPreconditions } from '../../../conversationTools/conversationToolPreconditions';
import { changeDeclaration } from '../../../conversationTools/changeDeclaration';
import type { ConversationToolOffer } from '../../../conversationTools/conversationToolOffer';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  composer,
  noIO,
  textData,
  yes,
} from '../testSupport/conversationToolOfferRequests';

function checkOffer(offer: ConversationToolOffer, prepared: string[]) {
  const all = Object.values(conversationToolDeclarations);
  expect([...offer.offered].sort()).toEqual([...prepared].sort());
  expect([...prepared, ...offer.excluded.map(item => item.id)].sort()).toEqual(
    all.map(item => item.id).sort(),
  );
  for (const { id, precondition, reason } of offer.excluded) {
    expect(all.find(item => item.id === id)?.requires).toContain(precondition);
    expect(reason).toBe(conversationToolPreconditions[precondition]);
  }
}

test.each(Array.from({ length: 16 }, (_, index) => index))(
  'text and voice list the same tools and read the same bound sources (combination %i)',
  async mask => {
    const enabled = (bit: number) => Math.floor(mask / 2 ** bit) % 2 === 1;
    const readers = {
      readHealthContext: enabled(0) ? noIO : undefined,
      summaryArtifactDiscovery: enabled(1) ? noIO : undefined,
      conversationArtifactDiscovery: enabled(2) ? noIO : undefined,
      researchArtifactDiscovery: enabled(3) ? noIO : undefined,
    };
    const text = await prepareTextOffer({ observer: composer(), readers });
    expect(text.nativeIds).toEqual(text.ids);
    checkOffer(text.offer, text.ids);
    const live = bindOwnedLiveConversationInvocation({
      data: { ...textData(), ...readers },
      registry: new LocalEvidenceReferenceRegistry(),
      current: yes,
      permits: yes,
      beforeRead: noIO,
    })!;
    const bound = live.tools.map(tool => tool.id);
    // What there is to read never changes either list. A call changes memories
    // with a tool; a typed answer carries its changes itself.
    checkOffer(live.toolOffer, [...text.ids, changeDeclaration.name]);
    expect(bound).toEqual(text.bound.filter(id => !text.actions.includes(id)));
    // A citation source is usable with any one of the three catalogs.
    for (const id of [ids.recordSource, ids.memorySource])
      expect(bound.includes(id)).toBe(enabled(1) || enabled(2) || enabled(3));
  },
);
