import { visitConversationToolId } from '../../agent/visitQuestions/conversationEvidenceTool';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import { maintainedSourceFiles } from '../../../test-support/maintainedSourceFiles';

declare const require: (specifier: string) => unknown;
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { relative, resolve } = require('node:path') as {
  relative(from: string, to: string): string;
  resolve(...paths: string[]): string;
};

const source = resolve(__dirname, '../..');

// `toolsFor` builds the stock reads that every model tool list starts from.
// No module is exempt here.
test('every module that assembles the stock reads asks the shared builder', () => {
  const outside = maintainedSourceFiles(source)
    .filter(file => !relative(source, file).includes('testSupport'))
    .filter(file => {
      const code = readFileSync(file, 'utf8');
      return (
        /(?<!function )\btoolsFor\(/u.test(code) &&
        !code.includes('offerConversationTools(')
      );
    })
    .map(file => relative(source, file));
  expect(outside).toEqual([]);
});

/** The one reader outside the shared list, and only until #4423 closes it:
 * Visit Questions reads the meals and photos of a period with it. */
const temporaryException = [visitConversationToolId];

test('no module gives a reader an ID that the shared list does not declare', () => {
  const declared = new Set<string>(
    Object.values(conversationToolDeclarations).map(({ id }) => id),
  );
  const own = maintainedSourceFiles(source)
    .filter(file => !relative(source, file).includes('testSupport'))
    .map(file => readFileSync(file, 'utf8'))
    .filter(code => /execution: '(?:local|external)_read_only'/u.test(code))
    .flatMap(code => [
      ...code.matchAll(/(?:\bid:|ToolId =)\s*'([a-z]+(?:-[a-z]+)+)'/gu),
    ])
    .map(([, id]) => id!)
    .filter(id => !declared.has(id));
  expect([...new Set(own)]).toEqual(temporaryException);
});

// `sharedToolList.test.ts` compares the descriptions of every built list. This
// one also fails for a module that no list in the tests reaches.
test('no module writes a second description of a shared tool', () => {
  const second = maintainedSourceFiles(source)
    .filter(file => !relative(source, file).includes('testSupport'))
    .filter(file => {
      const code = readFileSync(file, 'utf8');
      return (
        // A reader states its description beside its execution kind.
        /execution: '(?:local|external)_read_only',\s*description:\s*['"`(]/u.test(
          code,
        ) ||
        // A wrapper extends the description of the tool it wraps.
        (code.includes('EvidenceSearchTool') &&
          /\bdescription:\s*\w+(?:\.\w+)*\.description\s*\+/u.test(code)) ||
        // A table of texts by tool ID.
        /'(?:local|artifact|remember|save)-[a-z-]+':\s*['"`]\w+ /u.test(code)
      );
    })
    .map(file => relative(source, file));
  expect(second).toEqual(['agent/visitQuestions/conversationEvidenceTool.ts']);
});
