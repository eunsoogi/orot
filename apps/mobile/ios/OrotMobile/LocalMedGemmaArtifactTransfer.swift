import Foundation

/// Foundation creates an ephemeral session and one owned task. Delegate
/// callbacks must match both objects; no task identifier or path crosses React.
final class LocalMedGemmaArtifactTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    enum Event: Sendable {
        case progress(Int64, Int64)
        case received
        case failed(LocalMedGemmaTransferError)
    }

    private let admission: LocalMedGemmaSettingsRetirement.Binding.TransferAdmission
    private let directory: URL
    private let notify: @Sendable (Event) -> Void
    private let delegateQueue: OperationQueue
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var publisher = LocalMedGemmaPublisherTransfer()
    private var stage: LocalMedGemmaReceivedBytes?
    private let officialLength: Int64
    private var expected: Int64 = 0
    private var lastProgress: Int64 = 0

    private init(admission: LocalMedGemmaSettingsRetirement.Binding.TransferAdmission, directory: URL,
                 exactLength: Int64, notify: @escaping @Sendable (Event) -> Void)
    {
        self.admission = admission
        self.directory = directory
        officialLength = exactLength
        self.notify = notify
        delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        super.init()
    }

    static func begin(
        binding: LocalMedGemmaSettingsRetirement.Binding, bearer: String?,
        directory: URL, notify: @escaping @Sendable (Event) -> Void,
    ) throws -> LocalMedGemmaArtifactTransfer {
        try beginTransport(
            binding: binding, bearer: bearer, directory: directory, configuration: .ephemeral,
            exactLength: LocalMedGemmaPublisherTransfer.artifactBytes, notify: notify,
        )
    }

    #if OROT_MEDGEMMA_SYNTHETIC_RT
        /// Not compiled into the app. Small host fixtures must use an
        /// intercepted URLSession and cannot alter the official app length.
        static func beginHostFixture(
            binding: LocalMedGemmaSettingsRetirement.Binding, bearer: String?,
            directory: URL, configuration: URLSessionConfiguration, exactLength: Int64 = 5,
            notify: @escaping @Sendable (Event) -> Void,
        ) throws -> LocalMedGemmaArtifactTransfer {
            guard (1 ... 1_048_576).contains(exactLength), !(configuration.protocolClasses ?? []).isEmpty
            else { throw LocalMedGemmaTransferError.invalidSize }
            return try beginTransport(
                binding: binding, bearer: bearer, directory: directory, configuration: configuration,
                exactLength: exactLength, notify: notify,
            )
        }
    #endif

    private static func beginTransport(
        binding: LocalMedGemmaSettingsRetirement.Binding, bearer: String?,
        directory: URL, configuration: URLSessionConfiguration, exactLength: Int64,
        notify: @escaping @Sendable (Event) -> Void,
    ) throws -> LocalMedGemmaArtifactTransfer {
        // No URLSession, task, filesystem operation or publication without
        // existing native access and a current, explicitly approved view owner.
        guard !binding.isRetired else { throw LocalMedGemmaTransferError.cancelled }
        let request = try LocalMedGemmaPublisherTransfer.authorizedRequest(bearer: bearer)
        let admission = try binding.claimTransfer()
        try LocalMedGemmaReceivedInventory.requireAvailableDestination(directory)
        let owner = LocalMedGemmaArtifactTransfer(
            admission: admission, directory: directory, exactLength: exactLength, notify: notify,
        )
        let config = configuration
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 3600
        let session = URLSession(configuration: config, delegate: owner, delegateQueue: owner.delegateQueue)
        owner.session = session
        let task = session.dataTask(with: request)
        owner.task = task
        do {
            try admission.resume(task)
            return owner
        } catch {
            session.invalidateAndCancel()
            throw error
        }
    }

    func cancel() {
        delegateQueue.addOperation { [self] in end(.failed(.cancelled)) }
    }

    private func matches(_ session: URLSession, _ task: URLSessionTask) -> Bool {
        self.session === session && self.task === task
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void)
    {
        guard matches(session, task), admission.isCurrent(task) else { completionHandler(nil); return }
        do {
            try completionHandler(publisher.redirect(response, to: request.url))
        } catch {
            completionHandler(nil)
            end(.failed((error as? LocalMedGemmaTransferError) ?? .invalidRedirect))
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void)
    {
        guard matches(session, dataTask), admission.isCurrent(dataTask), stage == nil,
              let http = response as? HTTPURLResponse
        else { completionHandler(.cancel); return }
        do {
            let metadata = try publisher.receive(http)
            guard metadata.length == officialLength else { throw LocalMedGemmaTransferError.invalidSize }
            expected = metadata.length
            stage = try LocalMedGemmaReceivedInventory.makeTransportStage(
                directory: directory, length: expected, digest: metadata.digest, admission: admission, task: dataTask,
            )
            completionHandler(.allow)
        } catch {
            completionHandler(.cancel)
            end(.failed((error as? LocalMedGemmaTransferError) ?? .file))
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard matches(session, dataTask), let stage else { return }
        do {
            try stage.append(data)
            // Bound main-actor work even when Foundation delivers tiny chunks.
            if stage.written == expected || stage.written - lastProgress >= 8 * 1024 * 1024 {
                lastProgress = stage.written
                notify(.progress(stage.written, expected))
            }
        } catch {
            end(.failed((error as? LocalMedGemmaTransferError) ?? .file))
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard matches(session, task) else { return }
        guard admission.isCurrent(task) else { end(.failed(.cancelled)); return }
        guard error == nil, let stage else { end(.failed(.transport)); return }
        do {
            _ = try stage.finish()
            end(.received)
        } catch {
            end(.failed((error as? LocalMedGemmaTransferError) ?? .file))
        }
    }

    private func end(_ event: Event) {
        guard let session else { return }
        self.session = nil
        if let task {
            admission.end(task)
        }
        task = nil
        stage?.discard()
        stage = nil
        session.invalidateAndCancel()
        notify(event)
    }
}

// Native-only ticket. Registry lookup consumes its unguessable ID before
// returning a retained object; two adoptions cannot own the same Swift +1.
