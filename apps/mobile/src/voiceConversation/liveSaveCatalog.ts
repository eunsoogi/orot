import { nativeToolParameterSchema } from '@orot/agent-runtime';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
  generatedSaveDeclarations,
} from '../conversationTools/generatedSaveDeclarations';
import {
  proposedStatement,
  statementSaveDeclaration,
  statementSaveDeclarations,
} from '../conversationTools/statementSaveDeclarations';
import {
  liveArgumentLimit,
  type StockLiveToolDescriptor,
} from './stockLiveToolCatalog';

/** What the app tells the call about one save. `saved` needs a storage
 * receipt; `unknown` means a write started without one and is never retried. */
export const liveSaveOutcomes = [
  'saved',
  'not_saved',
  'nothing_to_save',
  'unknown',
] as const;
export type LiveSaveOutcome = (typeof liveSaveOutcomes)[number];

export const isLiveSaveTool = (name: string) =>
  Boolean(statementSaveDeclaration(name) ?? generatedSaveDeclaration(name));

/** Only the tool and its outcome cross to the model: no original, title or
 * storage identity. */
export const liveSaveResult = (tool: string, status: LiveSaveOutcome) =>
  JSON.stringify({ tool, status });

const saveResult = (tool: string) => ({
  maxCodeUnits: 256,
  acceptsExact: (raw: string) =>
    liveSaveOutcomes.some(status => raw === liveSaveResult(tool, status)),
});

/** The saves a call registers after its reads: the user's own words, then the
 * stored originals. */
export const liveSaveDescriptors: readonly StockLiveToolDescriptor[] = [
  ...statementSaveDeclarations.map(({ name, description, inputSchema }) => ({
    declaration: {
      name,
      description,
      parameters: nativeToolParameterSchema(inputSchema),
    },
    arguments: {
      maxCodeUnits: liveArgumentLimit,
      acceptsExact: (raw: string) =>
        proposedStatement(name, JSON.parse(raw)) !== undefined,
    },
    result: saveResult(name),
  })),
  ...generatedSaveDeclarations.map(declaration => ({
    declaration,
    arguments: {
      maxCodeUnits: liveArgumentLimit,
      acceptsExact: (raw: string) =>
        acceptsGeneratedSaveTarget(declaration.name, JSON.parse(raw)),
    },
    result: saveResult(declaration.name),
  })),
];
