import {
  modelStepsAwaitingTools,
  toolFreeModelSteps,
} from '../toolFreeModelSteps';
import { maintainedSourceFiles } from '../../../test-support/maintainedSourceFiles';
import { toolFreeStepSites } from '../../../test-support/toolFreeModelStepSources';

declare const require: (specifier: string) => unknown;
declare const __dirname: string;
const { existsSync, readdirSync, readFileSync } = require('node:fs') as {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { relative, resolve, dirname } = require('node:path') as {
  dirname(path: string): string;
  relative(from: string, to: string): string;
  resolve(...paths: string[]): string;
};

const repo = resolve(__dirname, '../../../../..');
const mobile = 'apps/mobile/src/';
const integration = mobile + 'aiFeatures/integration/';
const runtime = 'packages/agent-runtime/src/';
const support =
  /(?:^|\/)(?:testSupport|testing|__fixtures__)\/|Fixtures?\.tsx?$|TestSupport\.tsx?$/u;

function sources() {
  const packages = resolve(repo, 'packages');
  return [
    resolve(repo, mobile),
    ...readdirSync(packages)
      .map(name => resolve(packages, name, 'src'))
      .filter(existsSync),
  ]
    .flatMap(maintainedSourceFiles)
    .filter(file => !support.test(relative(repo, file)));
}

test('every tool-free feature step is listed exactly once, with no stale entries', () => {
  const listed = [...toolFreeModelSteps, ...modelStepsAwaitingTools];
  const modules = listed.map(entry => entry.module);
  expect(new Set(modules).size).toBe(modules.length);
  expect(new Set(listed.map(entry => entry.step)).size).toBe(listed.length);
  const actual = sources().flatMap(path => {
    const file = relative(repo, path);
    return toolFreeStepSites(file, readFileSync(path, 'utf8'), specifier => {
      const producer = resolve(dirname(path), specifier + '.ts');
      return existsSync(producer) ? readFileSync(producer, 'utf8') : undefined;
    }).map(() => file);
  });
  expect(actual.sort()).toEqual(modules.sort());
});

// A step may leave this list when it gains tools. New feature outputs
// cannot opt out of the shared pool by registering another issue.
const originalOwners = new Map([
  [integration + 'healthPatternAnswerTask.ts', 3960],
  [integration + 'healthPatternRecommendations.ts', 3960],
  [mobile + 'agent/encounter/extraction.ts', 3968],
  [runtime + 'recap/extract.ts', 3968],
  [integration + 'sendConversationPhotoImage.ts', 3970],
  [integration + 'dailyReportModel.ts', 3942],
]);

test('the migration list can only shrink and each step retains its owner', () => {
  for (const entry of modelStepsAwaitingTools) {
    expect(Number.isInteger(entry.issue)).toBe(true);
    expect(originalOwners.get(entry.module)).toBe(entry.issue);
  }
});

test('each internal step has a reviewed use for its output', () => {
  // Keep the feature's direct answer distinct from the observation that a
  // later analysis consumes. Adding a helper requires reviewing its output.
  const helpers = toolFreeModelSteps.filter(
    step => step.use !== 'owner-exception',
  );
  expect(
    Object.fromEntries(helpers.map(step => [step.module, step.use])),
  ).toEqual({
    [runtime + 'multiAgent/conversationTemplateProposal.ts']:
      'choose-next-step',
    [runtime + 'multiAgent/contextualInitialReply.ts']: 'checked-opening',
    [runtime + 'conversationContext/summaryRequest.ts']: 'input-to-later-step',
    [mobile + 'carriedSummary/writeCarriedSummary.ts']: 'input-to-later-step',
    [integration + 'classifyHealthSummaryMemory.ts']: 'choose-next-step',
    [integration + 'rememberHealthSummarySection.ts']: 'choose-next-step',
    [mobile + 'diet/classifyDayPhotos.ts']: 'confirmed-photo',
    [mobile + 'diet/mealMenuRecognitionSend.ts']: 'confirmed-photo',
    [mobile + 'healthEvidence/conversationPhotoAnalysis.ts']:
      'input-to-later-step',
  });
});

test('only the two named user decisions allow a feature result without tools', () => {
  const exceptions = [];
  for (const helper of toolFreeModelSteps) {
    expect(originalOwners.has(helper.module)).toBe(false);
    expect(helper.reason.trim()).not.toBe('');
    if (helper.use === 'owner-exception') {
      expect(helper.decision).toBe(
        'https://github.com/eunsoogi/orot/issues/3938#issuecomment-7740739144',
      );
      exceptions.push([helper.step, helper.module]);
    } else {
      expect([
        'choose-next-step',
        'input-to-later-step',
        'checked-opening',
        'confirmed-photo',
      ]).toContain(helper.use);
    }
  }
  expect(exceptions.sort()).toEqual([
    [
      'calendar appointment classification',
      mobile + 'medicalAppointments/classificationWorkflow.ts',
    ],
    ['recording title', mobile + 'recording/recordingTitleRequest.ts'],
  ]);
});

test.each([
  'runMultiAgentWorkflow({ request, task, tools: [] })',
  'runMultiAgentWorkflow({ request, task })',
  'const tools = [] as const; runMultiAgentWorkflow({ task, tools })',
  'const base = executionOptions({ tools: [] }); runMultiAgentWorkflow({ ...base, request })',
  'invokeProductionRequest(provider, { messages })',
  'dispatchContextualOpening({ request: { messages } })',
  'const req = { messages } satisfies LanguageModelRequest; provider.generate(req)',
  'provider.stream({ messages, tools: undefined })',
  'const request = { messages, tools: enabled ? reads : [] }; callModel(provider, request)',
  'photo.send({ jpegBase64s, prompt })',
  'sendPhotosThroughModel(route.port, { prompt, jpegBase64s, signal }, beforeNativeStart)',
  'files.send({ text: prompt, document })',
])('finds an unlisted feature request in %s', code => {
  expect(toolFreeStepSites('feature.ts', code)).toHaveLength(1);
});

test.each([
  'const input = {messages}; provider.generate({...input, tools: []})',
  'const input = {messages}; provider.generate({...input})',
  'const input = {prompt, jpegBase64s}; photo.send({...input})',
  'const input = {text, document}; files.send({...input})',
  'const input = {task, request}; runMultiAgentWorkflow({...input})',
  'const input = {task}; runMultiAgentWorkflow({...input})',
  'const make = () => ({messages}); provider.generate(make())',
  'const tools = []; provider.generate({messages, tools: [...tools]})',
  'function reset(input) { return provider.generate({...input, tools: []}) }',
  'function reset(input) { return callModel(provider, {...input, tools: []}) }',
  'const doc = {document}; files.send({text, ...doc})',
  'const img = {prompt}; sendPhotosThroughModel(port, {...img, jpegBase64s})',
  'const build = () => { return {messages} }; provider.stream({...build()})',
  'const make = () => ({task, request}); runMultiAgentWorkflow(make())',
  'const base = {messages, tools: [read]}; const off = {tools: []}; provider.generate({...base, ...off})',
  'const none = [] as const; const copy = [...none]; provider.generate({messages, tools: [...copy, ...none]})',
  'const options = {tools: []}; const make = () => ({messages, ...options}); provider.generate(make())',
  'const tools = enabled ? reads : []; provider.generate({messages, tools: [...tools]})',
  'const selector = [{name: "classify-memory-request"}]; provider.generate({messages, tools: [...selector]})',
  'function make() { return {messages} }; provider.generate({...make()})',
  'const make = () => ({payload: {messages}}); const {payload} = make(); provider.generate(payload)',
  'const request = {messages}; const input = {request}; dispatchContextualOpening(input)',
  "import { dispatchContextualOpening as review } from './openingReviewTransport'; const make = () => ({messages}); review({request: make()})",
  'dispatchContextualOpening({request: {messages}, tools: [read]})',
])('finds locally assembled requests without tools in %s', code => {
  expect(toolFreeStepSites('feature.ts', code)).toEqual([1]);
});

test.each([
  'function pass(input) { return provider.generate({...input}) }',
  'function pass(input) { return runMultiAgentWorkflow({...input}) }',
  'function pass(options) { return runMultiAgentWorkflow({...options, task}) }',
  'function pass(options) { const copy = {...options, task}; return runMultiAgentWorkflow({...copy}) }',
  'function pass(input) { return callModel(provider, {...input, signal}) }',
  'const input = {messages}; function pass(input) { return provider.generate({...input}) }',
  'const input = {messages, tools: []}; provider.generate({...input, tools: [read]})',
  'const on = {tools: [read]}; provider.generate({messages, tools: [], ...on})',
  'const input = {task, request, tools: [read]}; runMultiAgentWorkflow({...input})',
  'const input = {prompt, tools: [read]}; photo.send({...input})',
  'const make = () => ({messages, tools: [read]}); provider.generate(make())',
  'const empty = []; provider.generate({messages, tools: [...empty, read]})',
  'const tools = [read]; provider.generate({messages, tools: [...tools]})',
  'const input = {text}; files.send({...input})',
  'const one = [{name: "classify-memory-request"}]; provider.generate({messages, tools: [...one, read]})',
  'const build = () => build(); provider.generate(build())',
  'const input = {...input}; provider.generate({...input})',
  'const tools = [...tools]; provider.generate({messages, tools})',
  'function forward(request) { return dispatchContextualOpening({request}) }',
  'dispatchContextualOpening({request: {messages, tools: [read]}, tools: []})',
  "import { dispatchContextualOpening as review } from './openingReviewTransport'; const make = () => ({messages, tools: [read]}); review({request: make()})",
])('ignores forwarded input and requests with tools in %s', code => {
  expect(toolFreeStepSites('feature.ts', code)).toEqual([]);
});

test('a transport can forward the decoded image but a new prompt counts', () => {
  const code = [
    'function readImageRequest(messages) { return {text, jpegBase64s} }',
    'const input = readImageRequest(messages)',
    'port.send({...input, signal})',
    'port.send({...input, text: prompt})',
    'port.send({...input, prompt})',
  ].join('\n');
  expect(
    toolFreeStepSites(runtime + 'imageInput/imageInputChatModel.ts', code),
  ).toEqual([4, 5]);
  expect(toolFreeStepSites('feature.ts', code)).toEqual([3, 4, 5]);
});

test('preserves multiple steps in one module, ignores wrappers and real tools', () => {
  const code = [
    'function pass(request) { return provider.generate(request); }',
    'const request = { messages, tools: offered }; provider.generate(request);',
    'function receive(request) { return callModel(provider, request); }',
    'const intermediate = { messages, tools: [] };',
    'runMultiAgentWorkflow({ request, tools: [read] });',
    'provider.generate({ messages });',
    'file.send({ text, document });',
    'function forward(port, input) { return sendPhotosThroughModel(port, input); }',
    'sendPhotosThroughModel(port, { prompt, jpegBase64s, tools: [read] });',
  ].join('\n');
  expect(toolFreeStepSites('feature.ts', code)).toEqual([6, 7]);
});

test('a separate request producer stops counting when it starts offering tools', () => {
  const code =
    "import { build as make } from './request'; provider.generate(make(input));";
  const build = (tools: string) =>
    'export function build() {return {messages,' + tools + '}}';
  expect(toolFreeStepSites('feature.ts', code, () => build(''))).toHaveLength(
    1,
  );
  expect(
    toolFreeStepSites('feature.ts', code, () => build('tools: [read]')),
  ).toHaveLength(0);
  expect(
    toolFreeStepSites(
      'feature.ts',
      code,
      () => 'const input = {messages}; export const build = () => ({...input})',
    ),
  ).toEqual([1]);
});
