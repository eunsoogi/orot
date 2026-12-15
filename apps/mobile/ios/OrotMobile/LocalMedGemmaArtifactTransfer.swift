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
    private let artifact: URL
    private var redirectedResponseURL: URL?
    private var stage: LocalMedGemmaReceivedBytes?
    private let officialLength: Int64
    private var expected: Int64 = 0
    private var lastProgress: Int64 = 0

    private init(admission: LocalMedGemmaSettingsRetirement.Binding.TransferAdmission, directory: URL, artifact: URL,
                 exactLength: Int64, notify: @escaping @Sendable (Event) -> Void)
    {
        self.admission = admission
        self.directory = directory
        self.artifact = artifact
        officialLength = exactLength
        self.notify = notify
        delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        super.init()
    }

    static func begin(
        binding: LocalMedGemmaSettingsRetirement.Binding,
        accessToken: String, directory: URL, notify: @escaping @Sendable (Event) -> Void,
    ) throws -> LocalMedGemmaArtifactTransfer {
        guard !binding.isRetired else { throw LocalMedGemmaTransferError.cancelled }
        let request = try LocalMedGemmaPublisherTransfer.authorizedRequest(accessToken)
        return try beginTransport(
            binding: binding, request: request, directory: directory, configuration: .ephemeral,
            exactLength: LocalMedGemmaPublisherTransfer.artifactBytes, notify: notify,
        )
    }

    #if OROT_MEDGEMMA_SYNTHETIC_RT
        /// Not compiled into the app. Small host fixtures must use an
        /// intercepted URLSession and cannot alter the official app length.
        static func beginHostFixture(
            binding: LocalMedGemmaSettingsRetirement.Binding, artifactURL: String,
            directory: URL, configuration: URLSessionConfiguration, exactLength: Int64 = 5,
            notify: @escaping @Sendable (Event) -> Void,
        ) throws -> LocalMedGemmaArtifactTransfer {
            guard (1 ... 1_048_576).contains(exactLength), !(configuration.protocolClasses ?? []).isEmpty
            else { throw LocalMedGemmaTransferError.invalidSize }
            guard let request = LocalMedGemmaPublisherTransfer.fixtureRequest(artifactURL)
            else { throw LocalMedGemmaTransferError.invalidResponse }
            return try beginTransport(
                binding: binding, request: request, directory: directory, configuration: configuration,
                exactLength: exactLength, notify: notify,
            )
        }
    #endif

    private static func beginTransport(
        binding: LocalMedGemmaSettingsRetirement.Binding, request: URLRequest,
        directory: URL, configuration: URLSessionConfiguration, exactLength: Int64,
        notify: @escaping @Sendable (Event) -> Void,
    ) throws -> LocalMedGemmaArtifactTransfer {
        // No URLSession, task, filesystem operation or publication without
        // existing native access and a current, explicitly approved view owner.
        guard !binding.isRetired else { throw LocalMedGemmaTransferError.cancelled }
        guard let artifact = request.url else { throw LocalMedGemmaTransferError.invalidResponse }
        let admission = try binding.claimTransfer()
        try LocalMedGemmaReceivedInventory.requireAvailableDestination(directory)
        let owner = LocalMedGemmaArtifactTransfer(
            admission: admission, directory: directory, artifact: artifact, exactLength: exactLength, notify: notify,
        )
        let config = configuration
        config.httpAdditionalHeaders = nil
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
        guard artifact == LocalMedGemmaPublisherTransfer.artifact, redirectedResponseURL == nil, stage == nil,
              let target = request.url,
              let permitted = LocalMedGemmaPublisherTransfer.redirectRequest(from: response, to: target)
        else {
            completionHandler(nil)
            end(.failed(.invalidRedirect))
            return
        }
        redirectedResponseURL = target
        completionHandler(permitted)
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void)
    {
        guard self.session === session, let task, admission.isCurrent(task),
              challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        else { completionHandler(.cancelAuthenticationChallenge, nil); return }
        completionHandler(.performDefaultHandling, nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void)
    {
        guard matches(session, task) else { completionHandler(.cancelAuthenticationChallenge, nil); return }
        urlSession(session, didReceive: challenge, completionHandler: completionHandler)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void)
    {
        guard matches(session, dataTask), admission.isCurrent(dataTask), stage == nil,
              let http = response as? HTTPURLResponse
        else { completionHandler(.cancel); return }
        do {
            let metadata = try LocalMedGemmaResponseMetadata.receive(
                http, expectedURL: redirectedResponseURL ?? artifact,
                maximumBytes: LocalMedGemmaPublisherTransfer.maximumBytes,
                requiresPublisherGrant: redirectedResponseURL == nil,
            )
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
        redirectedResponseURL = nil
        stage?.discard()
        stage = nil
        session.invalidateAndCancel()
        notify(event)
    }
}

// Native-only ticket. Registry lookup consumes its unguessable ID before
// returning a retained object; two adoptions cannot own the same Swift +1.
