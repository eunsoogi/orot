# Local multilingual RAG embeddings

> Current XCTest/XCUITest commands are in [development.md](development.md); the [requirement map](ios-validation.md) links the original scenarios to their maintained tests.

The iOS app uses IBM's [Granite Embedding 97M Multilingual R2](https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2) for on-device document and query vectors. The official checkpoint is pinned to `c61e626a6255c490879d0af885078b61929d51f6`. Its quantized ONNX artifact and tokenizer JSON/configuration are downloaded on first use, checked against pinned byte counts and SHA-256 digests, and kept in the app's purgeable cache (123,563,626 bytes total). The model produces 384-dimensional normalized CLS vectors without E5 role prefixes. It uses the same text encoding for documents and queries.

The native path uses ONNX Runtime 1.24.2 on its CPU execution provider and Hugging Face's official [Swift Transformers](https://github.com/huggingface/swift-transformers) Tokenizers product (SwiftPM 1.4.1). It does not claim Core ML or Neural Engine execution. The provider-neutral RAG service stores model identity, revision, dimension, and float32 vectors in the existing SQLCipher database. Previous E5 vectors are not reusable as Granite vectors. The first successful new-model index transaction retires the obsolete E5 vector and model metadata, while leaving original source records, source maps, and deletion fences intact. Existing evidence-indexing paths rebuild current authorized chunks under the new identity when needed. Once the replacement session loads successfully, its old downloaded E5 model cache is removed. The native batch processes each text independently to prevent dynamic quantization from changing a vector when unrelated texts are padded into a batch. Cancelling rejects the caller's request and prevents later texts; a synchronous ONNX call already in progress runs to completion.

A macOS ARM64 pilot with 10 synthetic documents and 12 Korean/English queries compared the previous E5 checkpoint with Granite: top-1 5/12 versus 10/12, top-3 8/12 versus 11/12, MRR 0.602 versus 0.878. The official Swift tokenizer matched 21/21 reference token sequences. This small diagnostic does not establish general retrieval quality or iOS acceptance.

## Hybrid retrieval

Search filters the supplied evidence chunks before asking either local candidate store for results. `timeRange.start` and `timeRange.end` are inclusive ISO timestamps with explicit offsets and compare against `effectiveTime`; a chunk without an effective time is excluded when a time bound is set. Record-type and review-state filters require exact matches. Encounter filtering uses only an explicit encounter ID on the chunk, including an encounter record's own ID or an appointment's `encounterId`; it does not infer an encounter from provenance IDs.

The mobile full-text store builds an FTS5 index from the current chunk snapshot inside the existing SQLCipher connection, with `temp_store` set to memory. It drops the temporary table after each query and does not keep a second persistent copy of source text. Query text is normalized into quoted Unicode prefix terms, and FTS5 BM25 order supplies the lexical rank. The shared RAG package combines that list with the locally stored vector ranking using reciprocal-rank fusion. Defaults are `lexicalWeight: 0.5`, `vectorWeight: 0.5`, `rrfConstant: 60`, and `candidateLimit: 20`; callers may override them, and invalid weights or limits are rejected. Results include the original evidence chunk and locator plus nullable lexical and vector ranks.

The shared SQLCipher/FTS probe in `apps/mobile/e2e/hybridRetrievalProbe.ts` uses synthetic chunks. Its persistence checks require a dedicated Simulator and a new app process for the second read. Development commands and preparation requirements belong in [the development guide](development.md).

The probe checks SQLCipher and FTS5 on the native connection, removes one synthetic vector to prove lexical-only retrieval, checks a vector-only result, verifies the requested filters and evidence locators, and confirms that the temporary FTS table is gone after each search. It then relaunches the app and repeats both searches without re-indexing, so the vector result comes from the persisted SQLCipher row.

## Historical E5 Simulator measurement

The previous E5 checkpoint recorded run used a Release build on an iPhone 17 Pro simulator running iOS 27.0, with the pinned model, six synthetic Korean records, and five Korean retrieval queries. The fixture covers medication, a stomach symptom, sleep, walking, and a lab appointment. It contains no personal records.

| Measurement                          |                                    First indexing run |                                                    App relaunch run |
| ------------------------------------ | ----------------------------------------------------: | ------------------------------------------------------------------: |
| Model asset preparation              | 18.20 s, including cold download and integrity checks |                   202 ms from the cached files and integrity checks |
| ONNX session load                    |                                                414 ms |                                                              370 ms |
| Search latency for five queries      |                        5, 4, 3, 5, 4 ms (4.2 ms mean) |                                                  588, 2, 3, 3, 2 ms |
| Top-1 / recall@3 / MRR               |                                      5/5 / 5/5 / 1.00 |                                                    5/5 / 5/5 / 1.00 |
| Persisted vectors read               |                                                     6 |                                                                   6 |
| Model preparation progress callbacks |                                      1,382, monotonic | Not applicable; this pass reads the saved index without re-indexing |

The first run's app-process physical footprint was 39,914,280 bytes (38.1 MiB) before model load and 520,162,520 bytes (496.2 MiB) after load. The peak sampled across embedding inference was 908,250,688 bytes (866.2 MiB); that probe includes a separate cancellation batch of eight long inputs, so it is not the peak for an ordinary short query alone. Footprint values are absolute process measurements, not memory deltas attributable solely to the model. After relaunch, the fresh process measured 506,350,688 bytes (482.7 MiB) before the new session load and 988,646,952 bytes (942.8 MiB) after load; the inference peak was 512,429,320 bytes (488.7 MiB).

The eight-item cancellation probe returned the cancellation result in 13 ms. A queued actor call completed after 651 ms, showing how long the synchronous ONNX inference took to drain after the caller had been cancelled. `inferenceMilliseconds` records the most recent native inference call; per-query search times above measure the full `service.search` call, including query embedding and ranking against the six-record fixture. The first search after relaunch includes lazy session setup, so it should not be averaged with the later warm searches.

These figures are one Simulator run, not a device-wide performance guarantee. The small synthetic fixture verifies Korean semantic retrieval for these five queries only. Physical-device measurements and Core ML/Neural Engine performance were not collected.

## Running the maintained checks

The `local-model` profile runs `LocalModelIntegrationTests` through `run-ios-local-model-tests.mjs`. Select the complete `all` group for focused execution because the fresh indexing and process-restart phases share persisted state. The development guide owns build, product verification and Simulator preparation commands.

The helper starts with an isolated app and Keychain, downloads and verifies the pinned model, records retrieval and cancellation measurements, then launches a new app process to inspect the saved SQLCipher vectors. The hybrid phases also retain the vector-only result, lexical-only result, filters, source locators and temporary-table cleanup checks. The historical measurements above remain evidence of their original run; a later test result must carry its own revision and runtime.
