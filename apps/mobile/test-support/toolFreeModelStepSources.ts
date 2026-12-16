import ts from 'typescript';
import { callName } from './modelRequestBindings';
import { modelRequestFactory, type SourceLookup } from './modelRequestFactory';

type Factory = ReturnType<typeof modelRequestFactory>;
type Request = ts.ObjectLiteralExpression;

function ownsWorkflowInput(
  request: Request,
  { field, locallyAssembled }: Factory,
) {
  // A continuation passes on the caller's options (and may wrap the provider).
  return (
    field(request, 'tools') ||
    field(request, 'request') ||
    field(request, 'initialEvidence') ||
    locallyAssembled(request)
  );
}

function sendsMedia(file: string, request: Request, field: Factory['field']) {
  if (field(request, 'prompt')) return true;
  const text = field(request, 'text');
  if (!text) return false;
  // The LangChain transport decodes an existing human message. Exclude
  // only the pair of fields from its decoder, never a new prompt or text.
  const images = field(request, 'jpegBase64s');
  if (
    file === 'packages/agent-runtime/src/imageInput/imageInputChatModel.ts' &&
    images &&
    ts.findAncestor(text, ts.isObjectLiteralExpression) ===
      ts.findAncestor(images, ts.isObjectLiteralExpression) &&
    ts.findAncestor(
      text,
      node =>
        ts.isFunctionDeclaration(node) &&
        node.name?.text === 'readImageRequest',
    )
  )
    return false;
  return [
    'jpegBase64',
    'jpegBase64s',
    'document',
    'photo',
    'photos',
    'image',
    'images',
    'file',
  ].some(key => field(request, key));
}

function translatesMessages(request: Request, field: Factory['field']) {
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
    const factory = modelRequestFactory(source, lookup);
    const { field, locallyAssembled } = factory;
    const input = factory.localValue(call.arguments[adapter ? 1 : 0]);
    const preparation = input && factory.siteOf(input);
    function inspect(candidate: Request) {
      if (!factory.withoutOfferedTools(candidate)) return;
      const site =
        preparation && ts.isCallExpression(preparation)
          ? preparation
          : factory.siteOf(candidate);
      found.add(site.getSourceFile() === source ? site : call);
    }
    const request = factory.featureRequest(input);
    if (request) {
      if (workflow) {
        if (ownsWorkflowInput(request, factory)) inspect(request);
      } else if (photo || kind === 'send') {
        if (sendsMedia(file, request, field)) inspect(request);
      } else if (
        (field(request, 'messages') ||
          field(request, 'tools') ||
          (adapter && locallyAssembled(request))) &&
        !translatesMessages(request, field)
      )
        inspect(request);
    } else if (
      kind === 'invokeProductionRequest' &&
      input &&
      ts.isIdentifier(input)
    ) {
      for (const built of factory.preparedRequests()) inspect(built);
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
