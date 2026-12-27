import type { FileTurnModel } from './selectedFileTurnModels';
import { earlierResultViews } from './viewAnswerRecords';

/** What the synthetic model answers from a view, and what no store may keep. */
export const viewAnswer = 'Synthetic answer from the view.';
/** The views in the tool definitions of one model request, with their tool. */
export function offeredViews(request: string) {
  const { tools } = JSON.parse(request);
  return (tools as readonly Record<string, any>[]).flatMap(tool => {
    const schema = tool.inputSchema ?? tool.input_schema ?? tool.parameters;
    const names: readonly string[] = schema?.properties?.view?.enum ?? [];
    return names.map(view => ({ tool: tool.name as string, view }));
  });
}

/** Cites what the view returned. A view without evidence supports no claim. */
export const viewReply = (citations: readonly string[], view?: string) =>
  JSON.stringify({
    type: 'result',
    value: {
      answerKind: !citations.length
        ? 'conversation'
        : view && Object.hasOwn(earlierResultViews, view)
          ? 'prior_output'
          : 'grounded',
      answer: viewAnswer,
      a2uiFrames: [],
    },
    citations,
  });

/** A model names no view for a plain search. A cloud model that takes documents names its period in another form. */
export function forModel(
  kind: FileTurnModel,
  { window, view, ...named }: Record<string, unknown>,
) {
  const rest = view === undefined ? named : { ...named, view };
  if (!window) return rest;
  return kind === 'cloud taking documents'
    ? { ...rest, period: { mode: 'dates', fixedDates: window } }
    : { ...rest, window };
}
