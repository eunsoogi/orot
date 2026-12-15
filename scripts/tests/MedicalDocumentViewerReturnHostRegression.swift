import Foundation

/// These extensions only wait on shipping tasks. No timers or real documents.
private extension MedicalDocumentRetainedViewer {
    var originalRead: Task<Void, Never>? {
        work
    }
}

private extension MedicalDocumentThumbnailView {
    var thumbnailRead: Task<Void, Never>? {
        work
    }

    var originalRead: Task<Void, Never>? {
        viewer.originalRead
    }
}

@main @MainActor struct ViewerReturnProbe {
    typealias Port = MedicalDocumentThumbnailReadPort
    enum Transition: CaseIterable { case lock, background, unlockFirst, foregroundFirst }
    enum Progress: CaseIterable { case notRequested, reading, beforePaint, painted, closed }
    enum Change: CaseIterable {
        case unchanged, fullQueue, keyLast, reattached, remove, revoke, reissue, forbid, restoredAccess, detached, windowLost
    }

    static func main() async {
        var count = 0, failures = 0
        for transition in Transition.allCases {
            for progress in Progress.allCases {
                let unfinished = progress == .reading || progress == .beforePaint
                for change in unfinished ? Change.allCases : [.unchanged] {
                    count += 1
                    if await !check(count, transition, progress, change) {
                        print("FAIL", transition, progress, change)
                        failures += 1
                    }
                }
            }
        }
        print("viewer return failures", failures, "cases", count)
        if failures > 0 {
            exit(1)
        }
    }

    static func check(
        _ number: Int, _ transition: Transition, _ progress: Progress, _ change: Change,
    ) async -> Bool {
        let window = UIWindow(), host = UIViewController()
        window.rootViewController = host
        let root = host.viewIfLoaded!
        root.window = window
        let tile = MedicalDocumentThumbnailView(frame: .zero)
        root.addSubview(tile)
        let id = UUID().uuidString.lowercased(), hash = "sha256:" + String(repeating: "f", count: 64)
        let grant = String(number)
        let app = UIApplication.shared
        app.applicationState = .active
        app.isProtectedDataAvailable = true
        Port.originals = 0
        Port.thumbnails = 0
        Port.holdFirst = progress == .reading
        Port.canAccept = true
        precondition(MedicalDocumentViewerLifetime.begin(grant, sourceID: id, hash: hash).boolValue)
        var available = false
        tile.onPreviewState = { available = $0["available"] as? Bool ?? false }
        tile.source = ["sourceId": id, "expectedContentHash": hash, "ownerRevision": grant]
        tile.didMoveToWindow()
        await tile.thumbnailRead?.value
        precondition(available && Port.thumbnails == 1)
        func page() -> MedicalDocumentLocalFileController? {
            let navigation = host.presentedViewController as? UINavigationController
            return navigation?.viewControllers.first as? MedicalDocumentLocalFileController
        }

        if progress != .notRequested {
            tile.viewerRequest = NSNumber(value: number)
        }
        let first = tile.originalRead
        if progress == .reading {
            precondition(first != nil)
            if Port.waiting == nil {
                await withCheckedContinuation { Port.entered = $0 }
            }
        } else {
            await first?.value
        }
        let old = page()
        if progress == .beforePaint {
            precondition(old != nil)
        }
        if progress == .painted || progress == .closed {
            precondition(old?.paint?() == true)
            if progress == .closed {
                old?.closed?()
            }
        }
        if transition != .background {
            app.isProtectedDataAvailable = false
            NotificationCenter.default.post(name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
        }
        if transition != .lock {
            app.applicationState = .background
            Port.phaseChanged(false)
        }
        switch change {
        case .revoke: _ = MedicalDocumentViewerLifetime.end(grant)
        case .reissue:
            precondition(MedicalDocumentViewerLifetime.end(grant).boolValue)
            precondition(MedicalDocumentViewerLifetime.begin(grant, sourceID: id, hash: hash).boolValue)
        case .remove: tile.source = nil
        case .windowLost: Port.lostWindow()
        case .forbid: tile.allowRead = false
        case .restoredAccess:
            tile.allowRead = false
            tile.allowRead = true
        case .keyLast: window.isKeyWindow = false
        case .reattached:
            tile.window = nil
            tile.didMoveToWindow()
            tile.window = window
            tile.didMoveToWindow()
        case .fullQueue: Port.canAccept = false
        case .detached:
            tile.superview = nil
            tile.didMoveToSuperview()
        case .unchanged: break
        }

        func activate() {
            app.applicationState = .active
            Port.phaseChanged(true)
            Port.phaseChanged(true)
        }
        func unlock() {
            app.isProtectedDataAvailable = true
            for _ in 0 ..< 2 {
                NotificationCenter.default.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
            }
        }
        let prior = Port.originals
        if transition == .foregroundFirst {
            activate()
        } else if transition != .background {
            unlock()
        }
        if transition == .foregroundFirst || transition == .unlockFirst {
            precondition(tile.originalRead == nil && Port.originals == prior)
        }
        if transition == .foregroundFirst {
            unlock()
        } else if transition != .lock {
            activate()
        }
        if change == .fullQueue || change == .keyLast {
            precondition(tile.originalRead == nil)
            Port.canAccept = true
            window.isKeyWindow = true
            let center = NotificationCenter.default
            if change == .keyLast {
                center.post(name: UIWindow.didBecomeKeyNotification, object: UIWindow())
                precondition(tile.originalRead == nil)
                center.post(name: UIWindow.didBecomeKeyNotification, object: window)
            } else {
                center.post(name: Port.capacityAvailable, object: nil)
            }
            precondition(tile.originalRead != nil)
            center.post(name: Port.capacityAvailable, object: nil)
        }
        await tile.originalRead?.value
        Port.waiting?.resume()
        Port.waiting = nil
        await first?.value

        let live = [.unchanged, .fullQueue, .keyLast, .reattached].contains(change) && progress != .closed
        let expected = progress == .notRequested ? 0 : (progress == .painted || !live ? 1 : 2)
        let shown = page()
        let painted = shown?.paint?() == true
        let valid = (progress != .painted || shown === old) &&
            painted == (live && progress != .notRequested) &&
            Port.originals == expected && Port.thumbnails == 1
        shown?.closed?()
        _ = MedicalDocumentViewerLifetime.end(grant)
        tile.source = nil
        return valid
    }
}
