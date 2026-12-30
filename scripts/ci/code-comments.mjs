import { basename, extname } from 'node:path';
import ts from 'typescript';

// Blanks the comments of a file for the size budgets. Where a file is unusual, the text stays: a
// comment that is counted costs a line, but code that is taken for a comment hides from its budget.

const SCRIPT = /^\.[cm]?[jt]sx?$/;
const C_LIKE = /^\.(?:swift|mm?|h|hpp|cc?|cpp|strings|jsonc|clang-format|swiftformat)$/;
const HASH = /^\.(?:sh|rb|py|ya?ml|properties|env|gitignore|editorconfig|xcfilelist)$/;
const HASH_NAMES = new Set(['Podfile', 'Gemfile', '.gitattributes', '.xcode.env']);
const XML = /^\.(?:xml|plist|storyboard|entitlements|xcprivacy|xcscheme|xcworkspacedata)$/;
/** Quoted XML, or else a comment as the first group. */
const XML_COMMENT = /<!\[CDATA\[[\s\S]*?\]\]>|(<!--[\s\S]*?-->)/g;
const C_COMMENT = /\/\/.*|\/\*[\s\S]*?\*\//y;
/** The start of a text. Swift puts `#` around a raw text or a regular expression. */
const C_TEXT = /(#*)("""|")|()(')|(#+)(\/)/y;
/** The marks of the lists and quotes around a line, then the fence of a code sample. */
const FENCE = /^((?:[ \t>*+-]|\d+[.)])*)(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

const blank = (text) => text.replace(/\S/g, '');

/** Blank the comments of TypeScript or JavaScript: everything its parser finds between two tokens. */
function withoutScriptComments(text, path) {
  if (!/\/[/*]/.test(text)) return text;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  let [code, end] = ['', 0];
  const visit = (node) => {
    const parts = node.getChildren(file).filter((part) => !ts.isJSDoc(part));
    // A JSX comment is wrapped in braces: {/* reason */}
    const isEmpty = ts.isJsxExpression(node) && !node.expression;
    if (parts.length && !isEmpty) return parts.forEach(visit);
    const start = isEmpty ? node.end : node.getStart(file);
    code += blank(text.slice(end, start)) + text.slice(start, node.end);
    end = node.end;
  };
  visit(file);
  return code;
}

/** Blank the comments of Swift or a C language, reading each text to its own end. */
function withoutCComments(text) {
  let at = 0;
  const next = (pattern) => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match;
  };
  /** Pass a text. Swift code between `\(` and `)` can hold further texts. */
  const passText = ([, hashes, double, , single, marks, slash]) => {
    const raw = hashes ?? marks ?? '';
    const quote = double ?? single ?? slash;
    while (at < text.length && !text.startsWith(quote + raw, at)) {
      // Only a text with three quotes goes on in the next line.
      if (quote !== '"""' && text[at] === '\n') return;
      if (!text.startsWith(`\\${raw}`, at)) at += 1;
      else {
        at += raw.length + 2;
        if (text[at - 1] === '(') passCode(true);
      }
    }
    at += quote.length + raw.length;
  };
  const passCode = (isInside) => {
    let [code, depth] = ['', 0];
    while (at < text.length) {
      const start = at;
      const comment = next(C_COMMENT);
      const opened = !comment && next(C_TEXT);
      if (opened) passText(opened);
      else if (!comment) at += 1;
      if (isInside && text[start] === '(') depth += 1;
      if (isInside && text[start] === ')' && depth-- === 0) break;
      code += comment ? blank(comment[0]) : text.slice(start, at);
    }
    return code;
  };
  return passCode(false);
}

/**
 * Blank the comments of Markdown that start a line. Every other mark is shown as text or sits in a
 * list, a quote or a sentence, where it hides nothing after its own paragraph.
 */
function withoutMarkdownComments(text) {
  let [fence, isComment] = [null, false];
  const lines = text.split('\n');
  const lastEnd = lines.findLastIndex((line) => line.includes('-->'));
  const visit = (line, index) => {
    if (!fence && !isComment && index <= lastEnd) isComment = line.startsWith('<!--');
    if (isComment) {
      const end = line.indexOf('-->');
      isComment = end < 0;
      return isComment ? '' : line.slice(end + 3);
    }
    const [, prefix, ticks, name, waves, title] = FENCE.exec(line.trimEnd()) ?? [];
    const mark = ticks ?? waves;
    const inner = line.replace(/^[ \t>]+/, (marks) => ' '.repeat(marks.length));
    // A sample in a list or a quote also ends with that list or quote.
    if (fence && inner.trim() && inner.search(/\S/) < fence.width) {
      fence = null;
      return visit(line, index);
    }
    if (!fence) fence = mark ? { mark, width: prefix.length } : null;
    else if (
      mark?.startsWith(fence.mark) &&
      !(name ?? title) &&
      /^[ \t>]*$/.test(prefix) &&
      prefix.length <= fence.width + 3
    )
      fence = null;
    return line;
  };
  return lines.map(visit).join('\n');
}

/** Blank every comment that the language of the file knows. */
export function withoutComments(text, path) {
  const extension = extname(path) || basename(path);
  if (SCRIPT.test(extension)) return withoutScriptComments(text, path);
  if (C_LIKE.test(extension)) return withoutCComments(text);
  if (extension === '.md') return withoutMarkdownComments(text);
  if (XML.test(extension))
    return text.replace(XML_COMMENT, (match, comment) => (comment ? blank(match) : match));
  if (HASH.test(extension) || HASH_NAMES.has(basename(path)))
    return text.replace(/^[ \t]*#.*/gm, '');
  return text;
}
