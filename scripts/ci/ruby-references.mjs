import { callArguments, shownValues } from './expression-values.mjs';
import { fileNames } from './shell-references.mjs';

/** What a Ruby file loads or launches without showing the file name. CocoaPods runs these files. `relative` lists `require_relative` targets. */
export function rubyReferences(source) {
  const text = source.replace(/^\s*#.*$/gm, '');
  const names = new Set();
  const unresolved = [];
  const relative = [];
  for (const { index } of text.matchAll(/\brequire_relative\b/g)) {
    const target = /^require_relative\s*\(?\s*(['"])([^'"#]+)\1\s*\)?\s*(?:$|;)/m.exec(
      text.slice(index),
    );
    if (target?.index === 0) relative.push(target[2]);
    else unresolved.push('computed require_relative');
  }
  for (const { index } of text.matchAll(/(?<![\w.:'"])require\b(?![\w.])/g)) {
    const after = text.slice(index + 7);
    // CocoaPods asks Node for the location of a package file; its arguments are checked below.
    if (/^\s+Pod::Executable\.execute_command\(/.test(after)) continue;
    if (!/^\s*\(?\s*(['"])[\w-][^'"#]*\1/.test(after)) unresolved.push('computed require');
  }
  if (
    /(?<![\w.:])(?:load|autoload|system|exec|spawn|fork|eval)\b\s*\(?\s*['"\w[]|\b(?:popen|capture2e?|capture3|pipeline)\w*\b|\.(?:system|exec|spawn|load)\b|\b(?:instance|class|module)_eval\b(?!\s*(?:do|\{))|`|%x\W/.test(
      text,
    )
  )
    unresolved.push('runs code from Ruby');
  try {
    const literals = [];
    const shown = shownValues(text, [], literals);
    for (const match of text.matchAll(/\bexecute_command\(/g)) {
      const given = callArguments(text, match.index + match[0].length - 1);
      if (!given.every((value) => shown(value, 0))) unresolved.push('launches from Ruby');
    }
    literals.flatMap(fileNames).forEach((name) => names.add(name));
  } catch (error) {
    unresolved.push(error.message);
  }
  return { names, unresolved, relative };
}
