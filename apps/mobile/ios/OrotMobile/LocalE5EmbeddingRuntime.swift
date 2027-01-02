import Foundation
import OnnxRuntimeBindings
import Tokenizers

private struct LocalE5PreparedModel {
    let session: ORTSession
    let tokenizer: any Tokenizer
}

enum LocalE5EmbeddingRuntimeError: LocalizedError {
    case invalidRequest(String)
    case modelUnavailable(String)
    case invalidOutput(String)

    var code: String {
        switch self {
        case .invalidRequest: "INVALID_REQUEST"
        case .modelUnavailable: "MODEL_UNAVAILABLE"
        case .invalidOutput: "INVALID_MODEL_OUTPUT"
        }
    }

    var errorDescription: String? {
        switch self {
        case let .invalidRequest(message), let .modelUnavailable(message), let .invalidOutput(message): message
        }
    }
}

actor LocalE5EmbeddingRuntime {
    static let shared = LocalE5EmbeddingRuntime()

    private let assetStore = LocalE5ModelAssetStore()
    private var preparedModel: LocalE5PreparedModel?
    private let preparation = LocalE5Preparation<LocalE5PreparedModel>()
    private var downloadMilliseconds: Double?
    private var sessionLoadMilliseconds: Double?
    private var footprintBeforeLoad: UInt64?
    private var footprintAfterLoad: UInt64?
    private var inferenceMilliseconds: Double?
    private var inferencePeakFootprint: UInt64?

    func prepare(
        requestId: String,
        cancellation: LocalE5PreparationCancellation,
        onProgress: @escaping (Int64, Int64) async -> Void,
    ) async throws {
        let model = try await preparation.prepare(
            requestId: requestId, total: LocalE5ModelAssets.totalByteCount, cancellation: cancellation, onProgress: onProgress,
        ) { progress in
            try await self.loadModel(onProgress: progress)
        }
        try Task.checkCancellation()
        try cancellation.check()
        preparedModel = model
    }

    private func loadModel(onProgress: @escaping (Int64, Int64) -> Void) async throws -> LocalE5PreparedModel {
        let downloadStart = ProcessInfo.processInfo.systemUptime
        let files = try await assetStore.prepare(onProgress: onProgress)
        try Task.checkCancellation()
        recordDownloadTime((ProcessInfo.processInfo.systemUptime - downloadStart) * 1000)

        let footprintBefore = LocalE5ProcessMetrics.physicalFootprintBytes()
        let sampler = LocalE5MemorySampler()
        sampler.start()
        let loadStart = ProcessInfo.processInfo.systemUptime
        let tokenizer = try await AutoTokenizer.from(modelFolder: files.tokenizerFolder)
        let environment = try ORTEnv(loggingLevel: ORTLoggingLevel.warning)
        let options = try ORTSessionOptions()
        try options.setIntraOpNumThreads(2)
        // Keep the validated iOS path on ORT's CPU provider; this integration does not claim Core ML or Neural Engine execution.
        let session = try ORTSession(env: environment, modelPath: files.model.path, sessionOptions: options)
        let loadTime = (ProcessInfo.processInfo.systemUptime - loadStart) * 1000
        let footprintAfter = LocalE5ProcessMetrics.physicalFootprintBytes()
        let loadPeak = sampler.stop()
        try Task.checkCancellation()
        recordLoadMetrics(loadTime, before: footprintBefore, after: footprintAfter, peak: loadPeak)
        assetStore.retireLegacyModelCache()
        return LocalE5PreparedModel(session: session, tokenizer: tokenizer)
    }

    func embedBatch(_ texts: [String], role: String, requestId _: String) throws -> [[Double]] {
        try Task.checkCancellation()
        guard let model = preparedModel else {
            throw LocalE5EmbeddingRuntimeError.modelUnavailable("The local embedding model has not been prepared.")
        }
        guard role == "document" || role == "query" else {
            throw LocalE5EmbeddingRuntimeError.invalidRequest("Embedding role must be document or query.")
        }
        guard !texts.isEmpty, texts.count <= 8, texts.allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else {
            throw LocalE5EmbeddingRuntimeError.invalidRequest("Embedding batches require one to eight non-empty texts.")
        }

        // Quantized Granite activations are input-dependent: padding with an
        // unrelated record changes its vector. Run texts independently so
        // queries and persisted vectors remain comparable across batch shapes.
        let sampler = LocalE5MemorySampler()
        sampler.start()
        let start = ProcessInfo.processInfo.systemUptime
        var vectors: [[Double]] = []
        for text in texts {
            try Task.checkCancellation()
            let ids = try inputIds(text, tokenizer: model.tokenizer)
            let shape = [NSNumber(value: 1), NSNumber(value: ids.count)]
            let inputs: [String: ORTValue] = try [
                "input_ids": tensor(ids, shape: shape),
                "attention_mask": tensor(Array(repeating: Int64(1), count: ids.count), shape: shape),
            ]
            let outputs = try model.session.run(withInputs: inputs, outputNames: ["last_hidden_state"], runOptions: nil)
            guard let hidden = outputs["last_hidden_state"] else {
                throw LocalE5EmbeddingRuntimeError.invalidOutput("ONNX Runtime omitted last_hidden_state.")
            }
            try vectors.append(clsPool(hidden, sequenceLength: ids.count))
        }
        let duration = (ProcessInfo.processInfo.systemUptime - start) * 1000
        let peak = sampler.stop()
        inferenceMilliseconds = duration
        if let peak {
            inferencePeakFootprint = max(inferencePeakFootprint ?? 0, peak)
        }
        try Task.checkCancellation()
        return vectors
    }

    func metrics() -> [String: Any] {
        [
            "modelLoaded": preparedModel != nil,
            "downloadMilliseconds": boxed(downloadMilliseconds),
            "sessionLoadMilliseconds": boxed(sessionLoadMilliseconds),
            "footprintBeforeLoadBytes": boxed(footprintBeforeLoad),
            "footprintAfterLoadBytes": boxed(footprintAfterLoad),
            "inferenceMilliseconds": boxed(inferenceMilliseconds),
            "inferencePeakFootprintBytes": boxed(inferencePeakFootprint),
            "executionProvider": "CPUExecutionProvider",
        ]
    }

    private func inputIds(_ text: String, tokenizer: any Tokenizer) throws -> [Int64] {
        // Granite's official tokenizer supplies CLS/SEP and uses the same text
        // format for documents and queries, rather than E5 role prefixes.
        let encoded = tokenizer.encode(text: text)
        guard let bos = tokenizer.bosTokenId, let eos = tokenizer.eosTokenId,
              encoded.first == bos, encoded.last == eos, encoded.count >= 2
        else {
            throw LocalE5EmbeddingRuntimeError.invalidOutput("The tokenizer returned unexpected boundary tokens.")
        }
        // Preserve SEP if the input exceeds the published model context.
        if encoded.count > LocalE5ModelAssets.maximumTokens {
            return encoded.prefix(LocalE5ModelAssets.maximumTokens - 1).map(Int64.init) + [Int64(eos)]
        }
        return encoded.map(Int64.init)
    }

    private func tensor(_ values: [Int64], shape: [NSNumber]) throws -> ORTValue {
        let data = values.withUnsafeBytes { buffer in
            NSMutableData(bytes: buffer.baseAddress!, length: buffer.count)
        }
        return try ORTValue(tensorData: data, elementType: .int64, shape: shape)
    }

    private func clsPool(_ output: ORTValue, sequenceLength: Int) throws -> [Double] {
        // The official pooling configuration selects the CLS token followed by
        // L2 normalization. The ONNX artifact returns individual token vectors.
        let data = try output.tensorData()
        let dimension = LocalE5ModelAssets.dimension
        guard data.length == sequenceLength * dimension * MemoryLayout<Float>.size else {
            throw LocalE5EmbeddingRuntimeError.invalidOutput("ONNX Runtime returned an unexpected tensor shape.")
        }
        let values = data.bytes.assumingMemoryBound(to: Float.self)
        let cls = (0 ..< dimension).map { Double(values[$0]) }
        let norm = sqrt(cls.reduce(0.0) { $0 + $1 * $1 })
        guard norm.isFinite, norm > 0 else {
            throw LocalE5EmbeddingRuntimeError.invalidOutput("The embedding output cannot be normalized.")
        }
        return cls.map { $0 / norm }
    }

    private func boxed(_ value: Any?) -> Any {
        value ?? NSNull()
    }

    private func recordDownloadTime(_ value: Double) {
        downloadMilliseconds = value
    }

    private func recordLoadMetrics(_ value: Double, before: UInt64?, after: UInt64?, peak: UInt64?) {
        sessionLoadMilliseconds = value
        footprintBeforeLoad = before
        footprintAfterLoad = after ?? peak
    }
}
