import ts from 'typescript';
import {
  callName,
  field,
  localValue,
  withoutOfferedTools,
} from './modelRequestSyntax';
import {
  featureRequest,
  preparedRequests,
  type SourceLookup,
} from './modelRequestFactory';

type Request = ts.ObjectLiteralExpression;

function ownsWorkflowInput(request: Request) {
  // A continuation passes on the caller's options (and may wrap the provider).
  return (
    field(request, 'tools') ||
    field(request, 'request') ||
    field(request, 'initialEvidence') ||
    !request.properties.some(ts.isSpreadAssignment)
  );
}

function sendsMedia(request: Request) {
  if (field(request, 'prompt')) return true;
  return (
    !!field(request, 'text') &&
    /\b(?:jpegBase64s?|document|photos?|images?|file)\b/u.test(
      request.getText(),
    )
  );
}

function translatesMessages(request: Request) {
  const messages = field(request, 'messages');
  return (
    messages &&
    ts.isPropertyAccessExpression(messages) &&
    ts.isCallExpression(messages.expression) &&
    callName(messages.expression) === 'toNativeMessages'
  );
}

/** Inventory feature boundaries, not prompts within a workflow. Count
 * separate request sites in one file separately. Two provider branches
 * dispatching one prepared request still represent one step. */
export function toolFreeStepSites(
  file: string,
  code: string,
  lookup?: SourceLookup,
): number[] {
  if (
    !/\b(?:runMultiAgentWorkflow|invokeProductionRequest|callModel|invokeDailyAnalysis|generate|stream|send|sendPhotosThroughModel|invoke)\b/u.test(
      code,
    )
  )
    return [];
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const found = new Set<ts.Node>();

  function inspect(request: Request, site: ts.Node) {
    if (withoutOfferedTools(request))
      found.add(request.getSourceFile() === source ? request : site);
  }

  function examine(call: ts.CallExpression) {
    const kind = callName(call);
    const workflow = kind === 'runMultiAgentWorkflow';
    // The shared image adapter accepts a port before the request. Only its
    // caller owns the prompt, not a wrapper forwarding a request parameter.
    const photo = kind === 'sendPhotosThroughModel';
    const adapter =
      photo ||
      kind === 'callModel' ||
      kind === 'invokeProductionRequest' ||
      kind === 'invokeDailyAnalysis';
    if (
      !workflow &&
      !adapter &&
      !['generate', 'stream', 'invoke', 'send'].includes(kind)
    )
      return;
    const input = localValue(call.arguments[adapter ? 1 : 0]);
    const request = featureRequest(source, input, lookup);
    if (request) {
      if (workflow) {
        if (ownsWorkflowInput(request)) inspect(request, call);
      } else if (photo || kind === 'send') {
        // The transport forwards an existing prompt, converting only the JPEG list.
        if (
          sendsMedia(request) &&
          !(
            file.endsWith('/providers/imageInputPort.ts') &&
            field(request, 'text')?.getText() === 'text'
          )
        )
          inspect(request, call);
      } else if (
        (adapter || field(request, 'messages')) &&
        !translatesMessages(request)
      )
        inspect(request, call);
    } else if (
      kind === 'invokeProductionRequest' &&
      input &&
      ts.isIdentifier(input)
    ) {
      for (const built of preparedRequests(source)) inspect(built, call);
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) examine(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found].map(
    node => source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
  );
}
