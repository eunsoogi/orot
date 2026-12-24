import type { LanguageModelRequest } from '@orot/model-runtime';

const marker = 'Available evidence: ';

/** The opaque IDs in the task's own evidence list. The runtime binds citations
 * from these, so it sends no second list of references to echo. */
export function offeredEvidenceIds(request: LanguageModelRequest): string[] {
  for (const message of [...request.messages].reverse()) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const line = message.content
      .split('\n')
      .find(text => text.startsWith(marker));
    if (line)
      return (
        JSON.parse(line.slice(marker.length)) as { evidenceId: string }[]
      ).map(item => item.evidenceId);
  }
  throw new Error('The synthetic request did not include its evidence.');
}
