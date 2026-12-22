import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
  generatedSaveDeclarations,
} from '../conversationTools/generatedSaveDeclarations';
import type { StockLiveToolDescriptor } from './stockLiveToolCatalog';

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
  Boolean(generatedSaveDeclaration(name));

/** Only the tool and its outcome cross to the model: no original, title or
 * storage identity. */
export const liveSaveResult = (tool: string, status: LiveSaveOutcome) =>
  JSON.stringify({ tool, status });

/** The stored-original saves a call registers after its reads. */
export const liveSaveDescriptors: readonly StockLiveToolDescriptor[] =
  generatedSaveDeclarations.map(declaration => ({
    declaration,
    arguments: {
      maxCodeUnits: 1024,
      acceptsExact: raw =>
        acceptsGeneratedSaveTarget(declaration.name, JSON.parse(raw)),
    },
    result: {
      maxCodeUnits: 256,
      acceptsExact: raw =>
        liveSaveOutcomes.some(
          status => raw === liveSaveResult(declaration.name, status),
        ),
    },
  }));
