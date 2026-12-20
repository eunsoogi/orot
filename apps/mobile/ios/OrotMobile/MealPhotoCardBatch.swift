import Foundation
#if canImport(React)
    import React
#endif

/// Cached reads bypass the file writer. Only bounded cold rendering runs concurrently;
/// the protected store still publishes a derived file on the same queue as deletion.
final class MealPhotoCardBatch {
    private let read = DispatchQueue(label: "orot.meal-photo.card-cache", qos: .userInitiated)
    private let render: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "orot.meal-photo.card-stamp"
        queue.maxConcurrentOperationCount = 3
        queue.qualityOfService = .userInitiated
        return queue
    }()

    private let renderer: (Data, String) throws -> Data

    init(renderer: @escaping (Data, String) throws -> Data = {
        try MealPhotoStamper.stamp($0, text: $1, card: true)
    }) {
        self.renderer = renderer
    }

    private let lock = NSLock()
    private var current: [String: UUID] = [:]

    private struct Item {
        let id: String
        let text: String
        let key: String
        let ticket: UUID
    }

    func prepare(
        _ requests: [[String: Any]],
        store: MealPhotoFileStore,
        writer: DispatchQueue,
        emit: @escaping (String, MealPhotoStampOutcome) -> Void,
        finished: @escaping () -> Void,
    ) {
        let group = DispatchGroup()
        var seen = Set<String>()
        for request in requests {
            guard let rawID = request["id"] as? String,
                  let id = try? store.normalizedIdentifier(rawID), rawID == id, seen.insert(id).inserted,
                  let text = request["text"] as? String, let key = request["key"] as? String
            else { continue }
            let ticket = UUID()
            lock.withLock { current[id] = ticket }
            let item = Item(id: id, text: text, key: key, ticket: ticket)
            group.enter()
            read.async { [self] in
                let finish = { (outcome: MealPhotoStampOutcome) in
                    let owned = self.lock.withLock {
                        guard self.current[item.id] == item.ticket else { return false }
                        self.current.removeValue(forKey: item.id)
                        return true
                    }
                    if owned {
                        DispatchQueue.main.async { emit(item.id, outcome) }
                    }
                    group.leave()
                }
                do {
                    let display = try store.existingFileURL(id, .display)
                    if let ready = try store.freshStampedFileURL(id, key: item.key, variant: .cardStamp) {
                        finish(.ready(ready))
                        return
                    }
                    render.addOperation { [self] in
                        prepareCold(item, display: display, store: store, writer: writer, finish: finish)
                    }
                } catch MealPhotoFileStoreFailure.fileMissing {
                    finish(.missing)
                } catch {
                    finish(.failed(MealPhotoImporter.reason(for: error)))
                }
            }
        }
        group.notify(queue: .main, execute: finished)
    }

    private func owns(_ item: Item) -> Bool {
        lock.withLock { current[item.id] == item.ticket }
    }

    private func prepareCold(
        _ item: Item,
        display: URL,
        store: MealPhotoFileStore,
        writer: DispatchQueue,
        finish: @escaping (MealPhotoStampOutcome) -> Void,
    ) {
        guard owns(item) else { finish(.missing); return }
        let bytes: Data
        do {
            bytes = try autoreleasepool {
                try renderer(Data(contentsOf: display), item.text)
            }
        } catch {
            finish((try? store.existingFileURL(item.id, .display)) == nil
                ? .missing : .failed(MealPhotoImporter.reason(for: error)))
            return
        }
        writer.sync { [self] in
            guard owns(item) else { finish(.missing); return }
            do {
                let ready = try store.writeStamped(bytes, id: item.id, key: item.key, variant: .cardStamp)
                finish(.ready(ready))
            } catch MealPhotoFileStoreFailure.fileMissing {
                finish(.missing)
            } catch {
                finish(.failed(MealPhotoImporter.reason(for: error)))
            }
        }
    }
}

#if canImport(React)
    public extension MealPhotoModule {
        @objc(prepareCardStamps:batch:resolver:rejecter:)
        func prepareCardStamps(
            _ requests: [[String: Any]],
            batch: String,
            resolver resolve: @escaping RCTPromiseResolveBlock,
            rejecter reject: @escaping RCTPromiseRejectBlock,
        ) {
            guard !batch.isEmpty, batch.utf8.count <= 128, requests.count <= 64 else {
                reject("MEAL_PHOTO_FAILED", "The meal photo card request is invalid.", nil)
                return
            }
            cardStamps.prepare(requests, store: store, writer: work) { [weak self] id, outcome in
                let result: [String: String] = switch outcome {
                case let .ready(url): ["status": "ready", "stamped": url.absoluteString]
                case .missing: ["status": "missing"]
                case let .failed(reason): ["status": "failed", "reason": reason.rawValue]
                }
                self?.sendEvent(withName: "MealPhotoCardStamp", body: ["batch": batch, "id": id, "result": result])
            } finished: {
                resolve(NSNull())
            }
        }
    }
#endif
