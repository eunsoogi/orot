import { ko } from '../../../i18n/ko';
import {
  conversationToolCatalog,
  conversationToolCatalogGroups,
  projectConversationToolCatalog,
} from '../conversationToolCatalog';
import { generatedSaveDeclarations } from '../../../conversationTools/generatedSaveDeclarations';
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

const generatedSaves = generatedSaveDeclarations.map(({ name }) => name);

test('states the Live write gap and shows the stored-original saves as supported', () => {
  const catalog = conversationToolCatalog();
  const actions = entries(catalog).filter(entry => entry.kind === 'action');
  expect(actions.map(entry => entry.id)).toEqual(
    declared.filter(tool => tool.kind === 'action').map(tool => tool.id),
  );
  for (const action of actions) {
    expect(action.text).toBe('available');
    expect(action.live).toBe(
      generatedSaves.some(name => name === action.id) ? 'available' : 'pending',
    );
  }
  // Each tool a voice call is not offered yet is being prepared there.
  const excluded = declared.filter(
    tool => !liveConversationToolPolicy[tool.id].live.startsWith('registered'),
  );
  const missing = entries(catalog).filter(entry => entry.live === 'pending');
  expect(missing.map(entry => entry.id).sort()).toEqual(
    excluded.map(tool => tool.id).sort(),
  );
  expect(catalog.livePending).toBe(excluded.length);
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

test('registration cannot override a missing request fact', () => {
  const registered = declared.map(tool => tool.id);
  expect(conversationToolCatalog(registered)).toEqual(
    conversationToolCatalog(),
  );
});

test('follows a wider Live offer when the registration carries it', () => {
  const base = conversationToolCatalog();
  const { recordingTranscript } = conversationToolDeclarations;
  const future = {
    ...conversationToolDeclarations,
    recordingTranscript: { ...recordingTranscript, requires: ['read-consent'] },
  } as const;
  const resolve = (registered: string[]) =>
    projectConversationToolCatalog(future, registered);
  const state = (registered: string[]) =>
    resolve(registered)
      .groups.flatMap(group => group.tools)
      .find(row => row.id === recordingTranscript.id)!.live;
  const narrower = widestLive().filter(id => id !== recordingTranscript.id);
  expect(state(narrower)).toBe('text-only');
  expect(state(widestLive())).toBe('available');
  expect(resolve(widestLive()).livePending).toBe(base.livePending);
});

test('being prepared for Live follows from the voice call offer alone', () => {
  // No list of pending tools is kept: a row is being prepared exactly when
  // the builder leaves the tool out of a voice call for a declared reason
  // other than search consent.
  const searches = declared
    .filter(tool => tool.requires.includes('search-consent'))
    .map(tool => tool.id);
  const call = offerConversationTools(voiceCallToolRequest(searches));
  for (const entry of entries()) {
    const left = call.excluded.find(item => item.id === entry.id);
    expect(entry.live === 'pending').toBe(
      Boolean(left && left.precondition !== 'search-consent'),
    );
    if (entry.live === 'pending') expect(widestLive()).not.toContain(entry.id);
  }
  // A call registers the visit questions save like the text route.
  expect(
    entries().find(entry => entry.id === conversationToolIds.visitQuestions),
  ).toMatchObject({ text: 'available', live: 'available' });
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
