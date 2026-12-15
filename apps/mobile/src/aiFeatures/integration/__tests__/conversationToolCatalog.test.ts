import { ko } from '../../../i18n/ko';
import {
  conversationToolCatalog,
  conversationToolCatalogGroups,
  livePreparedConversationTools,
} from '../conversationToolCatalog';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import {
  conversationToolDeclarations,
  conversationToolIds,
} from '../../../conversationTools/conversationToolDeclarations';
import { canonicalLiveCommonRegistration } from '../../../voiceConversation/ownedLiveConversationDeclarations';
import {
  liveConversationToolPolicy,
  registeredLiveConversationTools,
  searchGatedLiveConversationTools,
  voiceCallToolRequest,
} from '../../../voiceConversation/liveConversationToolPolicy';
import { conversationActionCatalog } from '../../../voiceConversation/testSupport/conversationActionCatalogFixture';

const entries = (catalog = conversationToolCatalog()) =>
  catalog.groups.flatMap(group => group.tools);
const declared = Object.values(conversationToolDeclarations);

/** The widest Live registration the app can make: v5 with both searches
 * granted. The policy test already pins the policy to the text builders. */
const widestLive = () =>
  canonicalLiveCommonRegistration({ policy: 'common-tools-v5' } as never, [
    ...searchGatedLiveConversationTools,
  ]).tools.map(tool => tool.name);

test('lists each canonical Conversation tool once, in purpose groups', () => {
  const ids = entries().map(entry => entry.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect([...ids].sort()).toEqual(
    Object.keys(liveConversationToolPolicy).sort(),
  );
  // Every action a text builder can offer reaches the catalog.
  for (const id of conversationActionCatalog()) expect(ids).toContain(id);
  // Groups keep display order; rows keep declaration order inside a group.
  const used = new Set(declared.map(tool => tool.group));
  expect(conversationToolCatalog().groups.map(group => group.group)).toEqual(
    conversationToolCatalogGroups.filter(group => used.has(group)),
  );
  for (const { group, tools } of conversationToolCatalog().groups)
    expect(tools.map(tool => tool.id)).toEqual(
      declared.filter(tool => tool.group === group).map(tool => tool.id),
    );
});

test('shows Live availability from the actual Live registration', () => {
  const live = entries()
    .filter(entry => entry.live === 'available')
    .map(entry => entry.id);
  const gated = entries()
    .filter(entry => entry.live === 'with-search-consent')
    .map(entry => entry.id);
  // Rows follow purpose groups, so compare membership, not order.
  expect([...live].sort()).toEqual([...registeredLiveConversationTools].sort());
  expect([...gated].sort()).toEqual(
    [...searchGatedLiveConversationTools].sort(),
  );
  expect([...live, ...gated].sort()).toEqual(widestLive().sort());
});

test('states the Live write gap instead of implying route parity', () => {
  const catalog = conversationToolCatalog();
  const actions = entries(catalog).filter(entry => entry.kind === 'action');
  expect(actions.map(entry => entry.id)).toEqual(
    declared.filter(tool => tool.kind === 'action').map(tool => tool.id),
  );
  for (const action of actions) {
    expect(action.text).toBe('available');
    expect(['pending', 'text-only']).toContain(action.live);
  }
  // Each tool a voice call is not offered is a Live gap; only the listed
  // tools are described as being prepared.
  const excluded = declared.filter(
    tool => !liveConversationToolPolicy[tool.id].live.startsWith('registered'),
  );
  const missing = entries(catalog).filter(
    entry => entry.live === 'pending' || entry.live === 'text-only',
  );
  expect(missing.map(entry => entry.id).sort()).toEqual(
    excluded.map(tool => tool.id).sort(),
  );
  expect(catalog.liveUnavailable).toBe(excluded.length);
  expect(catalog.livePending).toBe(livePreparedConversationTools.length);
  // Searches need the same Conversation-tab consent on both routes.
  for (const id of searchGatedLiveConversationTools)
    expect(entries(catalog).find(entry => entry.id === id)?.text).toBe(
      'with-search-consent',
    );
});

test('never claims Live availability for a tool the registration lacks', () => {
  // A stale or narrower registration (here v4 without the search tools and
  // without the health tool) must not be covered over by the policy.
  const narrower = registeredLiveConversationTools.filter(
    id => id !== 'local-health-context',
  );
  const catalog = entries(conversationToolCatalog(narrower));
  expect(catalog.find(entry => entry.id === 'local-health-context')?.live).toBe(
    'text-only',
  );
  for (const id of searchGatedLiveConversationTools)
    expect(catalog.find(entry => entry.id === id)?.live).toBe('text-only');
});

test('follows a wider Live registration without a catalog change', () => {
  const base = conversationToolCatalog();
  const added = [
    // A text-only write, a composer read and a pending write.
    conversationToolIds.answer,
    conversationToolIds.heartRate,
    conversationToolIds.statedMemory,
  ];
  const wider = conversationToolCatalog([...widestLive(), ...added]);
  for (const id of added)
    expect(entries(wider).find(entry => entry.id === id)?.live).toBe(
      'available',
    );
  expect(wider.liveUnavailable).toBe(base.liveUnavailable - added.length);
  expect(wider.livePending).toBe(base.livePending - 1);
});

test('a tool being prepared for Live is not offered on a voice call', () => {
  // The list is a display fact; if a voice call is offered a listed tool,
  // the list is stale and the row must say supported instead.
  const searches = declared
    .filter(tool => tool.requires.includes('search-consent'))
    .map(tool => tool.id);
  const call = offerConversationTools(voiceCallToolRequest(searches));
  expect(livePreparedConversationTools.length).toBeGreaterThan(0);
  for (const id of livePreparedConversationTools) {
    expect(declared.map(tool => tool.id)).toContain(id);
    expect(call.offers(id)).toBe(false);
    expect(widestLive()).not.toContain(id);
  }
  // The visit questions save is not being prepared; it is not supported.
  expect(
    entries().find(entry => entry.id === conversationToolIds.visitQuestions),
  ).toMatchObject({ text: 'available', live: 'text-only' });
});

test('does not depend on a provider or selected model', () => {
  // The projection takes no provider input; repeated reads stay identical.
  expect(conversationToolCatalog()).toEqual(conversationToolCatalog());
});

test('has localized copy for every row without internal identifiers', () => {
  const copy = ko as Record<string, string>;
  for (const entry of entries()) {
    for (const part of ['name', 'description']) {
      const text = copy[`settings.aiTools.tool.${entry.copyKey}.${part}`];
      expect(text).toBeTruthy();
      expect(text).not.toContain(entry.id);
      expect(text).not.toMatch(/[a-z]+-[a-z]+/u);
    }
  }
});
