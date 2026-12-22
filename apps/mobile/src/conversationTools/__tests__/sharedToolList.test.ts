import { textRequests } from '../../aiFeatures/integration/testSupport/conversationToolOfferRequests';
import { voiceOfferSnapshot } from '../../aiFeatures/integration/testSupport/conversationToolOfferProbe';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import {
  featureToolLists,
  textToolList,
} from '../../aiFeatures/integration/testSupport/featureToolLists';

/**
 * Every AI feature's real tool list, with a model that calls tools and no
 * search consent. What a request carries, its consent for reads and where the
 * model runs decide what a call answers, never which tools are listed.
 */
const declared = Object.values(conversationToolDeclarations);
const complete = declared
  .filter(
    tool => !(tool.requires as readonly string[]).includes('search-consent'),
  )
  .map(tool => tool.id as string)
  .sort();

test('every feature list holds only declared tools, each once, and no search', async () => {
  for (const [feature, build] of Object.entries(featureToolLists)) {
    const ids = await build();
    expect([feature, ids.length > 0]).toEqual([feature, true]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(complete).toEqual(expect.arrayContaining([...ids]));
  }
});

test.each(Object.keys(featureToolLists))(
  '%s offers the complete shared list',
  async feature => {
    expect([...(await featureToolLists[feature]!())].sort()).toEqual(complete);
  },
);

const sameListAnywhere = async (feature: string) => {
  const build = featureToolLists[feature]!;
  for (const toolCalling of [true, false])
    expect(await build({ toolCalling, remote: true })).toEqual(
      await build({ toolCalling, remote: false }),
    );
};
const sameList =
  '%s offers the same list to an on-device model and a cloud model';
// A call's model always runs in the cloud, so a call has no other side.
test.each(Object.keys(featureToolLists).filter(name => !name.includes('call')))(
  sameList,
  sameListAnywhere,
);

test('what is on screen never changes the list, on either kind of model', async () => {
  for (const { observer, ...request } of Object.values(textRequests)) {
    if (request.search) continue;
    for (const remote of [false, true]) {
      if (remote && observer.photoInput) continue;
      const ids = await textToolList({ remote }, observer, request);
      expect([...ids].sort()).toEqual(complete);
    }
  }
});

test('only tool calling and search consent decide what is offered', () => {
  const facts = new Set<string>(declared.flatMap(tool => tool.requires));
  expect([...facts].sort()).toEqual(['search-consent', 'tool-calling-model']);
  for (const { id, requires } of declared)
    expect([id, requires]).toEqual([
      id,
      expect.arrayContaining(['tool-calling-model']),
    ]);
});

// A call's realtime model always calls tools.
test.each(Object.keys(featureToolLists).filter(name => !name.includes('call')))(
  '%s offers no tool to a model that cannot call tools',
  async feature => {
    for (const remote of [false, true])
      expect(
        await featureToolLists[feature]!({ toolCalling: false, remote }),
      ).toEqual([]);
  },
);

test('a call lists a search only with its search consent and the v5 consent to return results', () => {
  const search = declared
    .filter(({ requires }) =>
      (requires as readonly string[]).includes('search-consent'),
    )
    .map(({ id }) => id);
  const listed = (policy: string) =>
    voiceOfferSnapshot({ policy, search } as never).registered.filter(id =>
      (search as readonly string[]).includes(id),
    );
  expect(listed('common-tools-v3')).toEqual([]);
  expect(listed('common-tools-v4')).toEqual([]);
  expect(listed('common-tools-v5')).toEqual(search);
});
