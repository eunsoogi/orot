import { createRequire } from 'node:module';

// Reads from the syntax of the app every element that its components create, so that a control with
// neither an identifier nor a fixed text can be named by what the source calls its label.

const { ACTION_HANDLER, LABELS } = createRequire(import.meta.url)(
  '../jest/user-feature-owners.cjs',
);
/** Calls that only arrange the words of the value before the dot. */
const ARRANGING = /^(?:filter|join|trim|map|concat)$/;
const MAX_DEPTH = 6;

/**
 * Read the elements of the given syntax trees. Each has its `owner`, the component around it, its
 * `type`, the names of the properties it sets as `keys`, and the leaves of its label and handler. A
 * leaf is one value the expression is made of: `{ kind, name }`, where the kind is `given` for a
 * property of the component itself, `text` for a text of the catalog and `data` for any other value.
 */
export function readElements(ts, files) {
  const { SyntaxKind } = ts;
  const elements = [];
  const nameOf = (node) => {
    if (node.name) return node.name.getText();
    let { parent } = node;
    // memo and forwardRef wrap the function of the component.
    while (parent && ts.isCallExpression(parent)) parent = parent.parent;
    const isNamed = parent && (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent));
    return isNamed ? parent.name.getText() : '';
  };
  /** The component that contains the element, or else the outermost function with a name. */
  const ownerOf = (node) => {
    let outer = null;
    for (let at = node.parent; at; at = at.parent)
      if (ts.isFunctionLike(at) && at.body && nameOf(at)) {
        outer = { node: at, name: nameOf(at) };
        if (/^[A-Z]/.test(outer.name)) break;
      }
    return outer;
  };
  const bound = (name) =>
    ts.isIdentifier(name)
      ? [name.text]
      : (name.elements ?? []).flatMap((item) => (item.name ? bound(item.name) : []));

  /** The declaration of a name inside the component, or `given` for one of its properties. */
  const lookUp = (name, from, owner) => {
    for (let node = from.parent; node; node = node.parent) {
      for (const item of node.statements ?? [])
        if (ts.isVariableStatement(item))
          for (const known of item.declarationList.declarations)
            if (bound(known.name).includes(name)) return known;
      if (node === owner?.node)
        return node.parameters.some((own) => bound(own.name).includes(name)) ? 'given' : null;
      if (node.parameters?.some((own) => bound(own.name).includes(name))) return null;
    }
    return null;
  };

  /** The leaves of an expression; `follow` replaces a constant by what it is made of. */
  const leavesOf = (expression, owner, follow) => {
    const leaves = [];
    const add = (kind, name) => {
      if (!leaves.some((leaf) => leaf.name === name)) leaves.push({ kind, name });
    };
    const wordOf = (node) => node.getText().replace(/\s+|[?!]/g, '');
    const walk = (node, depth) => {
      const go = (item) => walk(item, depth + 1);
      if (ts.isIdentifier(node)) {
        if (node.text === 'undefined') return;
        const known = lookUp(node.text, node, owner);
        const isOwn = known && known !== 'given' && !ts.isIdentifier(known.name);
        const from = isOwn && known.initializer;
        if (known === 'given') add('given', node.text);
        else if (from && ts.isIdentifier(from) && lookUp(from.text, from, owner) === 'given')
          add('given', node.text);
        else if (follow && known && !isOwn && known.initializer && depth < MAX_DEPTH)
          go(known.initializer);
        else add('data', node.text);
      } else if (ts.isPropertyAccessExpression(node)) {
        if (node.expression.getText() === 'props') add('given', node.name.text);
        else add(/(?:[cC]opy|Text)\.[\w.]+$/.test(node.getText()) ? 'text' : 'data', wordOf(node));
      } else if (ts.isCallExpression(node)) {
        const target = node.expression;
        const [first] = node.arguments;
        if (target.getText() === 't' && first) {
          const keys = [];
          const read = (item) => {
            if (ts.isStringLiteralLike(item)) keys.push(item.text);
            else if (ts.isConditionalExpression(item))
              [item.whenTrue, item.whenFalse].forEach(read);
            else keys.push(wordOf(item));
          };
          read(first);
          for (const key of keys) add('text', key);
        } else if (ts.isPropertyAccessExpression(target) && ARRANGING.test(target.name.text))
          go(target.expression);
        else add('data', wordOf(target));
      } else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(go);
      else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken
      )
        go(node.right);
      else if (ts.isElementAccessExpression(node)) add('data', wordOf(node));
      else if (ts.isFunctionLike(node)) readCalls(node.body, add, wordOf);
      else ts.forEachChild(node, go);
    };
    walk(expression, 0);
    return leaves;
  };
  /** A handler written in place is known by what it calls. */
  const readCalls = (body, add, wordOf) => {
    const walk = (node) => {
      if (ts.isCallExpression(node))
        add('data', `${wordOf(node.expression)}(${node.arguments.map(wordOf).join(',')})`);
      else ts.forEachChild(node, walk);
    };
    if (body) walk(body);
  };

  /** Check that an identifier is written here, not one that the caller of the component may give. */
  const isWritten = (node, owner) => {
    if (ts.isConditionalExpression(node))
      return isWritten(node.whenTrue, owner) && isWritten(node.whenFalse, owner);
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      const leaves = leavesOf(node, owner, false);
      return leaves.length > 0 && leaves.every(({ kind }) => kind !== 'given');
    }
    return true;
  };

  /** The expressions of the texts between the tags of an element. */
  const textsIn = (children) => {
    const texts = [];
    const hasElement = (node) =>
      ts.isJsxOpeningLikeElement(node) || Boolean(ts.forEachChild(node, hasElement));
    const walk = (item) => {
      if (ts.isJsxAttributes(item)) return;
      if (ts.isJsxExpression(item) && item.expression && !hasElement(item.expression))
        texts.push(item.expression);
      else ts.forEachChild(item, walk);
    };
    children.forEach(walk);
    return texts;
  };
  /** React reports a component's original name, even when JSX uses an alias or namespace. */
  const typesOf = (file) =>
    new Map(
      file.statements
        .filter(ts.isImportDeclaration)
        .flatMap(({ importClause }) => importClause?.namedBindings?.elements ?? [])
        .filter(({ propertyName }) => propertyName)
        .map(({ name, propertyName }) => [name.text, propertyName.text]),
    );
  const read = (node, path, aliases) => {
    const owner = ownerOf(node);
    const attributes = new Map();
    const spreads = [];
    for (const item of node.attributes.properties)
      if (ts.isJsxSpreadAttribute(item)) spreads.push(item.expression);
      else {
        const value = item.initializer;
        attributes.set(item.name.getText(), value?.expression ?? value ?? null);
      }
    const children = (ts.isJsxOpeningElement(node) ? node.parent.children : []).filter((item) =>
      ts.isJsxText(item) ? item.text.trim() : !ts.isJsxExpression(item) || item.expression,
    );
    const keys = [...attributes.keys()].filter((key) => key !== 'key');
    if (children.length && !keys.includes('children')) keys.push('children');
    const labels = LABELS.map((key) => attributes.get(key)).filter(Boolean);
    const sources = labels.length ? [labels[0]] : textsIn(children);
    const handlers = [...attributes].filter(([key, value]) => value && ACTION_HANDLER.test(key));
    const calls = [...attributes].filter(([key, value]) => value && /^on[A-Z]/.test(key));
    const merge = (values, follow) => values.flatMap((value) => leavesOf(value, owner, follow));
    const id = attributes.get('testID');
    const { line } = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart());
    const tag = node.tagName.getText().split('.').at(-1);
    elements.push({
      place: `${path}:${line + 1}`,
      path,
      owner: owner?.name ?? '',
      type: aliases.get(tag) ?? tag,
      keys: keys.sort(),
      isOpen: spreads.length > 0,
      isControl: handlers.length > 0,
      hasIdentifier: Boolean(id) && isWritten(id, owner),
      words: merge(sources, false),
      leaves: merge(sources, true),
      action: merge(calls.length ? calls.map(([, value]) => value) : spreads, false),
      /** The same for one property, for a component that shows what its caller gives. */
      property: (key) => {
        const value = attributes.get(key);
        if (value)
          return { words: leavesOf(value, owner, false), leaves: leavesOf(value, owner, true) };
        // An object that is spread may hold it; the rest of the own properties passes it on.
        const leaves = merge(spreads, false).map((leaf) =>
          leaf.kind === 'given' ? { ...leaf, name: key } : { ...leaf, kind: 'data' },
        );
        return { words: leaves, leaves };
      },
    });
  };
  for (const file of files) {
    const aliases = typesOf(file);
    const walk = (node) => {
      if (ts.isJsxOpeningLikeElement(node)) read(node, file.fileName, aliases);
      ts.forEachChild(node, walk);
    };
    walk(file);
  }
  return elements;
}
