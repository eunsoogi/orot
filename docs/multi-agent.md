# Multi-agent execution

Orot's shared agent runtime offers a bounded handoff from task response to evidence search. Providers that support native tool calling can select an eligible evidence tool directly; otherwise, the runtime can use a separate EvidenceResearcher role to return bounded JSON input. A task owns its response contract; the shared runtime owns routing, budgets, consent checks, evidence validation, and safe checkpoint metadata.

```mermaid
flowchart TD
    P[Consent for current payload] --> A[TaskResponder]
    A -->|validated result| Z[Local task validator]
    A -->|native tool call when supported| C[Local read-only evidence tool]
    A -->|evidence need without native tools| Q[Consent for researcher payload]
    Q --> B[EvidenceResearcher]
    B -->|allowlisted tool ID and typed input| C
    C --> D[Scope, coverage, revision, and freshness checks]
    D -->|current evidence| G[Renew consent for expanded payload]
    G --> E[TaskResponder revision]
    D -->|gap, conflict, truncation, stale source| F[Clarification or safe stop]
    E --> Z
    Z --> H[Result with validated citations]
```

## Role boundaries

- **TaskResponder** receives the task contract, user request, task context, and currently allowed evidence. It returns a task result, asks for one bounded evidence search, or requests a supplied tool directly when native tool calling is available. Its task-specific result is checked locally before it can be returned.
- **EvidenceResearcher** is the fallback for providers without native tool calling. It receives the request, the responder's evidence need, the allowed scope, and each allowlisted tool's description and input schema. It selects one tool and returns schema-limited JSON input. The runtime locally parses that input before dispatch; the researcher does not answer the task or execute the search.
- **Evidence tools** are injected deterministic `local_read_only` functions. When the selected provider advertises tool calling, the runtime offers eligible provided tools and accepts one requested call at a time after validating the response finish reason, tool ID, source kind, parsed input, allowed source scope, identity, and run budgets. It then enters the existing guarded search node. Invalid or unsupported calls stop as invalid output. Providers without native tool calling use the bounded `EvidenceResearcher` JSON path. When one reply requests several offered local reads, the runtime runs the first valid one and neither runs nor records the others, so the model can request them again in its next turn. A reply that mixes in an action, an external read, an unoffered name or a reused call identity is still refused. A read whose arguments fail its schema gets one correction request when the tool defines `nativeArgumentCorrection`; the corrected read cannot widen the refused scope, and a second failure ends the run. This applies equally when the provider adapter checked the schema first.

Interactive app callers use the trusted `executionLimits: 'unbounded'` policy. Model, tool and research-call totals, serialized request/result bytes, accumulated evidence, output-token overrides and elapsed-time cancellation are not app-imposed stop conditions for those callers. A search result limit is a page size, not a run-wide evidence allowance. Model-visible remaining capacity is explicitly `null`; Infinity is only an in-process comparison/control value and is not serialized into a request or checkpoint identity. LangGraph's default recursion ceiling is disabled for this policy.

Report tasks stop on progress, not on a count. With `nativeEvidenceProgress: 'until_unchanged'`, a read that finds nothing new closes the reads, and the model writes from the checked evidence. A read finds something new only when it returns a record that no earlier read of the same tool returned, or states a gap, conflict or checked status for the first time. The requested period, a page cursor, a count and a new receipt for a known record never count, and a refused or failed read counts once. A reader that always issues a new receipt, such as a health period or a public web search, marks a result without new findings with `noNewFindings`. With `correctUntilUnchanged`, a rejected answer or lookup is corrected again only after a new rejection reason and a changed answer, or after another completed read. When a request exceeds the capacity that the selected model measured or declared, `fitOverflowingNativeReads.ts` first shortens settled receipts and then closes the reads. Without a known capacity, the request goes to the provider unchanged. Every analysis route follows the same rules, on device and remote.

A Conversation answer has one size limit, so a model that never stops writing cannot keep a person waiting. `replyOutputLimit` allows an eighth of the context window that the selected model declares, or 4,096 output tokens when it declares none. The limit reads neither the provider nor the place where the model runs, and nothing measures time. The runtime counts the streamed text at four bytes per token and stops the request at the limit. An adapter also sends the limit when the provider's own control leaves reasoning out: Apple models get it as `maximumResponseTokens`. OpenAI and Gemini count reasoning in theirs, so nothing is sent. The Messages API requires a value, so Claude keeps the adapter's 4,096. A reply that reached the limit, or that filled the window after its request had fit, is never shown, saved or cited. The same request is then sent once more with the same reply format and consent check. A correction of missing citations uses the same single extra request. A request that was itself too large is not repeated. The Apple SDK reports a cut reply as complete, so the adapter compares the SDK's output token count with the limit that it sent. Before version 27.0 there is no count, and a missing required field shows the cut. Reports keep their own output rules.

The numeric defaults remain available for explicitly bounded library callers and their compatibility tests. They are not the interactive app's active ceilings. Provider context/rate limits, OS execution grants, user cancellation, exact-payload consent, source scope, deletion/freshness checks, schema validation and ambiguous-operation replay protection still apply. The runtime does not switch providers implicitly. Protocol correction attempts and optional opening previews remain separate from normal research capacity.

Public web search no longer caps total calls, explanation bytes, citation count or the cumulative valid stream. Incomplete transport-frame defenses remain. Full generated artifact content is retained and can enter an authorized model request; result previews and SQL/search pages are not substitutes for full source access. Scoped database reads page through the selected records without the former record-byte and snapshot-total exclusions. User history is not silently reduced to a fixed count or character allowance.

This does not remove every domain schema or change the meaning of a query. For example, health-context window and overview-series contracts, query validation, metadata identity validation and identifier-redaction defenses remain separate boundaries. A finite page/sample is not a claim that every source was inspected.

## Evidence and result checks

Evidence references retain source kind, source and evidence IDs, both revisions, a locator, effective time, unit, and review state. Query time ranges use exact half-open `fromInclusive` and `toExclusive` bounds. Coverage retains searched source IDs, requested and covered time ranges, gaps, truncation, result limit, and returned count. Tool results outside the selected tool's source kind, source ID, or time scope are rejected. Before the responder sees a result, the runtime checks that source revisions remain current. It returns clarification instead of a task result when coverage is missing, truncated, contradictory, or unchanged by the search.

The shared runtime includes adapters for `LocalRecordQueryService` health observations and transcript evidence. They pass the caller's half-open range unchanged, require a row limit no greater than the query API's 100-row cap, retain `hasMore` as coverage truncation, and let the storage API reject ranges longer than 366 days. Transcript adapters are bound to one `recordingSourceId`, which must already be in the allowed source IDs; stale derived-artifact links remain conflicts. The current health-observation query API cannot filter to individual record IDs, so its adapter rejects a scope that requests record-ID filtering. Each feature supplies the record-to-evidence mapper so source revisions, evidence revisions, locators, units, and review state remain tied to that feature's authoritative record contract.

The task responder supplies a JSON schema and a local `validateResult` function. Providers advertising structured output receive the schema in their request. Other providers return JSON text that the runtime parses locally. In both cases, the runtime validates the role protocol, task result, and every citation. A citation must exactly match a reference in the current evidence batch; unknown, stale, or duplicate citations are rejected.

## Consent and cancellation

Every remote model call goes through `ExecutionConsentPort.authorize` before provider dispatch. The request binds the selected provider, model, recipient, allowed evidence scope, and concrete messages sent to the model. The mobile `createExecutionConsentRegistry` reuses approval only for the same complete snapshot. Its confirmation callback must return `true` only after an explicit user action; a changed payload, provider, model, recipient, or scope requires a fresh confirmation. The registry keeps the canonical snapshot in its private in-memory closure and does not persist or log it. A local model call does not require remote-processing consent.

The provider contract does not accept an abort signal for `generate`. If a run is cancelled while that promise is outstanding, the runtime returns `underlying_call_unconfirmed` and stops every downstream node. For streaming providers, it requests iterator return and reports `iterator_return_requested`; that observation does not prove that the provider stopped its underlying operation.

No timer ends an answer or a report, on any model. Neither the runtime, an adapter nor the network transport measures silence or total time for one. It ends when the model completes it, the person stops it, or a real error arrives, such as a lost connection, a refusal, a reached context limit or a failed validation. The stop action stays available for the whole wait. Text that repeats or stays blank is not judged here either.

## Checkpoint and relaunch behavior

LangGraph checkpoints use the per-thread `BaseCheckpointSaver`; persistent memory items use the separate `BaseStore` contract described in [agent-memory.md](agent-memory.md). State contains only the operation/provider/model IDs, allowed scope and budgets, phase and call counts, evidence references, a small evidence-need enum, selected tool ID, pending-operation key, and terminal flag. It excludes user text, context, evidence content, tool input, model responses, citations, and final results.

An in-flight model or tool operation is marked pending and synchronously persisted before dispatch. If that write fails, the external operation does not start. A saved pending operation is not replayed. After relaunch, a saved graph may resume on its original `thread_id` only when the latest state is a supported non-terminal phase with valid counters, no pending operation, the same run identity and allowed scope, and evidence references that still pass source revision checks. The runtime restores only the exact saved references before invoking the graph from that saved state. Pending, completed, malformed, stale, and search-phase checkpoints fail closed; private search input is intentionally omitted.

The runtime rejects caller-supplied `checkpoint_id` and `checkpoint_map` selectors because state validation and graph invocation must refer to the same latest snapshot. It serializes invocations by `thread_id` so concurrent resumes cannot dispatch the same saved work. Portable `resumeFrom` checkpoints remain a separate fresh-thread path; if that thread already contains graph state, the invocation fails closed. A completed run cannot recover its result from a checkpoint, so callers must start a fresh run.

## Current integration boundary

This package provides shared contracts, bounded local-query adapters, a generic LangChain model bridge, and synthetic behavior tests. It does not provide a feature screen, source-specific provider or external-search implementation, or automatic memory-writing path. Visit-question generation (#30), calendar classification (#108), and disease-hypothesis/RAG/external-evidence behavior (#109) retain their feature ownership; the shared runtime does not wire their screens or data services. The mobile consent registry is an integration point; its caller supplies the explicit confirmation UI.

The handoff and consent tests use synthetic fixtures. They prove deterministic contract behavior, not a real provider session, personal-record access, or feature-level integration.
