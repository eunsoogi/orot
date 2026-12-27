#if OROT_TESTS
    import Foundation
    import QuartzCore
    import React

    /// Connects the opted-in native observer to the synthetic JavaScript writer.
    @objc(OrotRouteResponsiveness)
    final class OrotRouteResponsiveness: RCTEventEmitter {
        private static var enabled: Bool {
            UserDefaults.standard.string(forKey: "OROT_TEST_ROUTE_RESPONSIVENESS") == "YES"
        }

        @objc override static func requiresMainQueueSetup() -> Bool {
            false
        }

        override func supportedEvents() -> [String]! {
            ["routeWriterRequested", "routeReceipt"]
        }

        @objc func arm() {
            guard Self.enabled else { return }
            let writes = UserDefaults.standard.string(forKey: "OROT_TEST_ROUTE_WRITER") == "YES"
            DispatchQueue.main.async { [weak self] in
                RouteResponsivenessObserver.shared.arm(requestWriter: writes ? { sequence in
                    self?.sendEvent(withName: "routeWriterRequested", body: ["sequence": sequence])
                } : nil, publish: { receipt in
                    self?.sendEvent(withName: "routeReceipt", body: ["receipt": receipt])
                })
            }
        }

        /// Stamp the mark when it reaches native code, before waiting for the main thread.
        @objc(recordWriter:stage:)
        func recordWriter(_ sequence: NSNumber, stage: String) {
            let time = CACurrentMediaTime()
            guard Self.enabled, let stage = ResponsivenessWriterStage(rawValue: stage) else { return }
            let ordinal = sequence.intValue
            DispatchQueue.main.async {
                RouteResponsivenessObserver.shared.recordWriter(ordinal, stage: stage, at: time)
            }
        }
    }
#endif
