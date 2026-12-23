import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { conversationToolDeclarations } from '../conversationToolDeclarations';

/** Bookmarking a Daily Summary has nothing to act on in any feature the tests
 * run, so every call returns its declared result. */
export const refusedTool = conversationToolDeclarations.dailyReport.id;

/** Whether the model repeats one input or invents a new one for every call,
 * and how many calls each turn may answer with a declared result. */
export const endlessInputs = [
  ['the same input', 2],
  ['a new input each time', 16],
] as const;
export type EndlessInput = (typeof endlessInputs)[number][0];

/** Far above any bound: a turn without one fails before it fills the memory. */
const RUNAWAY = 60;

export const refusedCall = (input: EndlessInput, index: number) => ({
  id: `call-${index}`,
  name: refusedTool,
  arguments: {
    target: 'preceding_daily_report',
    ...(input === 'a new input each time' && { attempt: index }),
  },
});

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** The tools one request lists. A staged request names them in the prompt; the
 * model picks one there and calls it in the next request. */
export const listedTools = ({ messages, tools = [] }: LanguageModelRequest) => {
  const inventory = messages
    .map(message =>
      message.role === 'system'
        ? /Available reads: ([^.]*)/u.exec(String(message.content))
        : null,
    )
    .find(Boolean);
  return inventory ? inventory[1]!.split(', ') : tools.map(({ name }) => name);
};

/** A synthetic model that calls the refused tool for as long as a request
 * lets it, and answers only when no tool can be called any more. */
export function endlessToolCaller(
  input: EndlessInput,
  answer: (request: LanguageModelRequest) => string,
) {
  const requests: LanguageModelRequest[] = [];
  let calls = 0;
  const reply = (request: LanguageModelRequest): LanguageModelResponse => {
    if (requests.push(request) > RUNAWAY)
      throw new Error('The turn has no bound.');
    const listed =
      request.toolChoice !== 'none' &&
      request.tools?.some(({ name }) => name === refusedTool);
    if (listed) {
      calls += 1;
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [refusedCall(input, calls)],
      };
    }
    return complete(
      !request.tools?.length && listedTools(request).includes(refusedTool)
        ? JSON.stringify({ tool: refusedTool })
        : answer(request),
    );
  };
  return {
    requests,
    reply,
    calls: () => calls,
    generate: (async request =>
      providerSuccess(reply(request))) as LanguageModelProvider['generate'],
    stream: async function* (request) {
      yield providerSuccess({ type: 'completed', response: reply(request) });
    } as NonNullable<LanguageModelProvider['stream']>,
  };
}

/** Every request or result that carries the names of the tools that can act
 * carries exactly these, once. Quotes are escaped once per wire layer. */
export function expectToolsNamedOnce(
  sent: readonly unknown[],
  usable: readonly string[],
) {
  const named = sent
    .map(value =>
      [
        ...JSON.stringify(value)
          .replace(/\\+"/gu, '"')
          .matchAll(/"usableTools":(\[[^\]]*\])/gu),
      ].map(([, names]) => JSON.parse(names!)),
    )
    .filter(({ length }) => length);
  expect(named.length).toBeGreaterThan(0);
  for (const names of named) expect(names).toEqual([usable]);
}

/** The turn answered in one last request that offers no tool, and its first
 * refused call named the tools that can act. */
export function expectOneFinalStep(
  model: ReturnType<typeof endlessToolCaller>,
  calls: number,
  usable: readonly string[],
) {
  expect(model.calls()).toBe(calls);
  expectToolsNamedOnce(model.requests, usable);
  const last = model.requests.at(-1)!;
  expect(last.toolChoice === 'none' || !last.tools?.length).toBe(true);
}
