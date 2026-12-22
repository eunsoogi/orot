import {
  bindOwnedLiveStoredTarget,
  consumeStoredTarget,
  issuedStoredTarget,
  matchesStoredTarget,
} from '../src/multiAgent/ownedLiveStoredTarget';
import type { MultiAgentWorkflowOptions } from '../src/multiAgent/contracts';

const owner = {
  callId: 'call',
  sessionId: 'session',
  delegationId: 'delegation',
  responseId: 'response',
};
const toolId = 'save-stored-original';
const action = { id: toolId, completion: 'host_terminal' };

function bind(current = () => true) {
  const controller = new AbortController();
  const receipt = bindOwnedLiveStoredTarget({
    owner,
    toolId,
    signal: controller.signal,
    current,
  });
  return { receipt, controller };
}
const workflow = (fields: object = {}) =>
  ({
    request: '',
    tools: [],
    actions: [action],
    ...fields,
  }) as unknown as MultiAgentWorkflowOptions<unknown>;

test('admits only the one terminal action the app named, with no request text or read', () => {
  const receipt = bind().receipt!;
  expect(matchesStoredTarget(receipt, owner, workflow())).toBe(true);
  for (const fields of [
    { request: 'Save what I just said.' },
    { tools: [{ id: 'local-personal-records' }] },
    { actions: [] },
    { actions: [action, { ...action, id: 'another-write' }] },
    { actions: [{ ...action, id: 'another-write' }] },
    { actions: [{ id: toolId }] },
  ])
    expect(matchesStoredTarget(receipt, owner, workflow(fields))).toBe(false);
  expect(matchesStoredTarget(receipt, { ...owner, responseId: 'other' }, workflow())).toBe(false);
});

test('a copied, consumed or retired receipt grants nothing', () => {
  const { receipt, controller } = bind();
  expect(issuedStoredTarget({ ...receipt! }, owner)).toBe(false);
  expect(issuedStoredTarget(receipt!, { ...owner, callId: 'other' })).toBe(false);
  expect(issuedStoredTarget(receipt!, owner)).toBe(true);
  expect(consumeStoredTarget(receipt!)).toBe(true);
  expect(consumeStoredTarget(receipt!)).toBe(false);
  expect(issuedStoredTarget(receipt!, owner)).toBe(false);
  controller.abort();
  expect(receipt!.current()).toBe(false);
  expect(bind(() => false).receipt).toBeUndefined();
});
