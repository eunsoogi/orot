import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { stableEvidenceReference } from '../../aiFeatures/integration/stableEvidenceReference';
import {
  readScopedHealthAlias,
  type ScopedHealthAliasBinding,
} from '../../aiFeatures/integration/scopedHealthAliasBinding';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';

export class ScopedVisitHealthSources {
  private readonly entries = new WeakMap<
    VisitQuestionHealthContextSource,
    { binding: ScopedHealthAliasBinding; reference: string }
  >();
  capture(
    source: VisitQuestionHealthContextSource,
    reference: EvidenceReference,
    binding: ScopedHealthAliasBinding | undefined,
  ) {
    if (binding)
      this.entries.set(source, {
        binding,
        reference: stableEvidenceReference(reference),
      });
  }
  captured(source: VisitQuestionHealthContextSource | undefined) {
    return source && this.entries.get(source);
  }
  matches(
    entry: NonNullable<ReturnType<ScopedVisitHealthSources['captured']>>,
    reference: EvidenceReference,
  ) {
    return entry.reference === stableEvidenceReference(reference);
  }
  read(
    entry: NonNullable<ReturnType<ScopedVisitHealthSources['captured']>>,
    read: () => Promise<HealthContextReport>,
    signal?: AbortSignal,
  ) {
    return readScopedHealthAlias(
      entry.binding,
      signal ?? entry.binding.run.signal,
      read,
    );
  }
}
