import { toolFreeStepSites } from '../../../test-support/toolFreeModelStepSources';

const make =
  'const make = (tools?: LanguageModelRequest["tools"]): LanguageModelRequest => ({messages, tools});';

test.each([
  ['[]', 1],
  ['undefined', 1],
  ['', 1],
  ['[read]', 0],
  ['opaqueTools', 0],
  ['enabled ? reads : []', 1],
])('resolves local request factory make(%s) at the call', (arg, count) => {
  const code = make + ' provider.generate(make(' + arg + '));';
  expect(toolFreeStepSites('feature.ts', code)).toHaveLength(count);
});

test('distinguishes calls to one factory and reuses a prepared request', () => {
  const code = [
    make,
    'provider.generate(make([read]));',
    'provider.generate(make([]));',
    'provider.stream(make([write]));',
    'const pending = make();',
    'if (stream) provider.stream(pending); else provider.generate(pending);',
  ].join('\n');
  expect(toolFreeStepSites('feature.ts', code)).toEqual([3, 5]);
});

test('a populated call cannot hide an empty call in the same module', () => {
  for (const calls of [
    'provider.generate(make([read])); provider.generate(make([]));',
    'provider.generate(make([])); provider.generate(make([read]));',
  ])
    expect(toolFreeStepSites('feature.ts', make + calls)).toEqual([1]);
});

test.each([
  'function make(tools) {return {messages, tools}}; provider.generate(make([]))',
  'const make = tools => ({task, request, tools}); runMultiAgentWorkflow(make([]))',
  'const make = (tools) => ({text, document, tools}); files.send(make([]))',
  'const make = (tools) => ({prompt, jpegBase64s, tools}); photo.send(make())',
  'const make = (name, list) => ({messages, tools:list}); provider.stream(make(name, []))',
  'const make = arg => { const tools = arg; return {messages, tools} }; callModel(provider, make([]))',
  'const make = arg => ({messages, tools:[...arg]}); const none = [] as const; provider.generate(make(none))',
  'const make = (tools = []) => ({messages, tools}); provider.generate(make(undefined))',
  'const make = options => ({messages, ...options}); provider.generate(make({tools: []}))',
  'const make = tools => ({messages, tools}); const wrap = list => make(list); provider.generate(wrap([]))',
  'const make = tools => ({messages, tools}); provider.generate({...make([read]), ...make([])})',
  'const make = (...tools) => ({messages, tools}); provider.generate(make())',
  'const make = tools => ({messages, tools}); const args = [[]] as const; provider.generate(make(...args))',
  'const make = (opts) => ({messages, tools: opts.tools}); provider.generate(make({tools: []}))',
  'const make = o => ({messages, tools: o["tools"]}); provider.generate(make({tools: []}))',
  'const make = o => {const {tools: list} = o; return {messages, tools: list}}; provider.generate(make({tools: []}))',
  'const make = ({tools}) => ({messages, tools}); provider.generate(make({tools: []}))',
  'const make = ({tools: list = []} = {}) => ({messages, tools: list}); provider.generate(make())',
  'const make = ({tools}) => ({messages, tools}); provider.generate(make({}))',
])('finds tool-free calls to a local producer in %s', code => {
  expect(toolFreeStepSites('feature.ts', code)).toEqual([1]);
});

test.each([
  'const make = (tools = [read]) => ({messages, tools}); provider.generate(make())',
  'const make = (tools = [read]) => ({messages, tools}); provider.generate(make(undefined))',
  'const make = ({tools}) => ({messages, tools}); provider.generate(make({tools: [read]}))',
  'const make = ({tools = [read]}) => ({messages, tools}); provider.generate(make({}))',
  'const off = undefined; const make = ({tools = [read]}) => ({messages, tools}); provider.generate(make({tools: off}))',
  'const make = o => {const {tools = [read]} = o; return {messages, tools}}; provider.generate(make({}))',
  'const make = o => ({messages, tools: o[key]}); provider.generate(make({tools: []}))',
  'const make = (tools = [read]) => ({messages, tools}); const missing = undefined; provider.generate(make(missing))',
  'const make = (tools) => ({messages, tools}); function pass(args) {return provider.generate(make(...args))}',
  'const make = (input) => ({messages, tools:input.tools}); function pass(x) {return provider.generate(make(x))}',
  'const make = ({tools}) => ({messages, tools}); function pass(x) {return provider.generate(make(x))}',
  'const make = (tools) => ({messages, tools}); function pass(tools) {return provider.generate(make(tools))}',
  'const make = options => ({messages, ...options}); provider.generate(make({tools: [read]}))',
  'const make = tools => ({messages, tools}); provider.generate({...make([]), ...make([read])})',
  'const make = (...tools) => ({messages, tools}); provider.generate(make(read))',
  'const make = value => value; function pass(input) { return provider.generate(make(input)) }',
  'const make = options => ({...options, task}); function pass(input) {return runMultiAgentWorkflow(make(input))}',
])('respects provided tools and opaque forwarding in %s', code => {
  expect(toolFreeStepSites('feature.ts', code)).toEqual([]);
});

test('binds an imported factory at each invocation, including its default', () => {
  const caller = [
    "import { build as make } from './producer';",
    'provider.generate(make());',
    'provider.generate(make([]));',
    'provider.stream(make([read]));',
  ].join('\n');
  const producer =
    'export const build = (tools = [read]) => ({messages, tools})';
  expect(toolFreeStepSites('feature.ts', caller, () => producer)).toEqual([3]);
});

test('one imported preparation stays one step across dispatch branches', () => {
  const caller = [
    "import { make } from './producer';",
    'const pending = make([]);',
    'if (stream) provider.stream(pending); else provider.generate(pending);',
  ].join('\n');
  const producer = 'export const make = tools => ({messages, tools})';
  expect(toolFreeStepSites('feature.ts', caller, () => producer)).toEqual([2]);
});

test('each locally prepared payload keeps its own call site', () => {
  const code = [
    'const make = tools => ({payload: {messages, tools}});',
    'const {payload: first} = make([]);',
    'const {payload: second} = make();',
    'provider.generate(first); provider.generate(second);',
  ].join('\n');
  expect(toolFreeStepSites('feature.ts', code)).toEqual([2, 3]);
});
