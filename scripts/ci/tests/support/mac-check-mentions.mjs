import { basename, extname } from 'node:path';
import ts from 'typescript';
import { isExcludedTool } from '../../mac-check-exclusions.mjs';

const TOOL_TREES = /^(?:scripts|\.github)\//;
const TOOL_NAMES =
  /(?:^|\/)(?:Podfile|package\.json|\.xcode\.env[^/]*|[^/]+\.(?:sh|rb|py|podspec|pbxproj|xcscheme|xcconfig|[cm]?js))$/;
const MODULE = /\.[cm]?[jt]s$/;
// A comment or a displayed step name runs nothing. pbxproj comments repeat names of real entries.
const NOT_FOLLOWED = /^\.github\/workflows\/|(?:^|\/)package\.json$/;
const PROSE = /^\s*(?:#|\/\/|(?:- )?(?:name|description):)/;

/** The strings of a module, the scripts of a package, or the lines of any other tool. */
export function toolTexts(path, text) {
  if (basename(path) === 'package.json') return Object.values(JSON.parse(text).scripts ?? {});
  if (!MODULE.test(path)) return text.split('\n').filter((line) => !PROSE.test(line));
  const found = [];
  const visit = (node) => {
    if (ts.isLiteralExpression(node) || ts.isTemplateMiddleOrTemplateTail(node)) found.push(node);
    else if (node.kind === ts.SyntaxKind.TemplateHead) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest));
  return found.map((node) => node.text);
}

/** Tools of the iOS compile and the Swift host, with every CI tool that one of them could load. */
export function macCheckTools(files, isInput) {
  return [...files.paths].filter(
    (path) =>
      isInput(path) &&
      !isExcludedTool(path) &&
      !files.symlinks.has(path) &&
      (TOOL_TREES.test(path) || TOOL_NAMES.test(path)),
  );
}

/** Names that only files inside an excluded directory have, with and without their extension. */
function ownNames(files, directory) {
  const outside = new Set();
  const own = new Set();
  for (const path of files.paths) {
    const name = basename(path);
    const names = path.startsWith(directory) ? own : outside;
    for (const spelling of [name, basename(name, extname(name))]) names.add(spelling);
  }
  return [...own].filter((name) => !outside.has(name));
}

/** Build a function that returns the words of a tool matching the pattern, or naming an own file. */
export function mentionFinder(pattern, files, directory) {
  const names = new Set(directory ? ownNames(files, directory) : []);
  const mentioned = (word) =>
    pattern.test(word) || (word.match(/[\w.+-]+/g) ?? []).some((name) => names.has(name));
  return (units) => units.flatMap((unit) => unit.split(/\s+/)).filter(mentioned);
}

/** Tools whose names appear, directly or through one another, in the given starting texts. Workflows
 * and manifests are not followed: tools compare against their names but never run them. */
export function namedTools(units, roots) {
  const shortName = (path) =>
    path
      .replace(/\/action\.yml$/, '')
      .split('/')
      .at(-1);
  const words = (texts) => new Set(texts.flatMap((text) => text.match(/[\w@.+-]+/g) ?? []));
  const reached = new Set();
  const pending = [...roots];
  while (pending.length) {
    const seen = words(pending.pop());
    for (const [path, texts] of units)
      if (!reached.has(path) && !NOT_FOLLOWED.test(path) && seen.has(shortName(path))) {
        reached.add(path);
        pending.push(texts);
      }
  }
  return reached;
}
