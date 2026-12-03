import BackgroundTasks
import CoreFoundation
import Foundation
import React
import UIKit

#if OROT_TESTS && (targetEnvironment(simulator) || OROT_PHYSICAL_BACKGROUND_ROUTING_TEST)
    /// Physical builds expose only the explicitly selected routing fixture.
    func conversationBackgroundFixtureAllowed(_ settings: UserDefaults) -> Bool {
        #if targetEnvironment(simulator)
            true
        #else
            settings.string(forKey: "OROT_TEST_BACKGROUND_ROUTING") == "1"
        #endif
    }

    /// Routing observes the continued grant even while the short lease remains active.
    func conversationFixtureGrant<Grant>(routing: Bool, owned: Bool, shortLease: Bool, grant: Grant?) -> Grant? {
        guard owned, routing || !shortLease else { return nil }
        return grant
    }

    /// Only fixed scheduler categories are allowed into the opt-in synthetic fixture log.
    func conversationSchedulerFailureCategory(isSchedulerDomain: Bool, code: Int) -> String {
        guard isSchedulerDomain else { return "other" }
        switch code {
        case 1: return "unavailable"
        case 2: return "tooManyPending"
        case 3: return "notPermitted"
        case 4: return "immediateRunIneligible"
        default: return "other"
        }
    }

    func observeConversationSubmissionFailure(_ error: Error) {
        let settings = UserDefaults.standard
        guard ProcessInfo.processInfo.arguments.contains("-OROT_CONVERSATION_EXECUTION_DIAGNOSTICS"),
              settings.string(forKey: "OROT_TEST_SCENARIO") == "conversation-background-retention",
              settings.string(forKey: "OROT_TEST_BACKGROUND_ROUTING") == "1" else { return }
        let failure = error as NSError
        let category = conversationSchedulerFailureCategory(isSchedulerDomain: failure.domain == BGTaskScheduler.errorDomain, code: failure.code)
        NSLog("OROT_CONVERSATION_EXECUTION submissionCategory=%@", category)
    }

    extension ConversationExecutionModule {
        func ownsShortLease(_ requestId: String) -> Bool {
            shortLeaseWitness(requestId) != nil
        }

        /// Signal the test host only after the saved answer and an actual background lease coexist.
        @objc(signalBackgroundCommit:token:resolver:rejecter:)
        func signalBackgroundCommit(_ requestId: String, token: String, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
            let settings = UserDefaults.standard
            guard conversationBackgroundFixtureAllowed(settings), settings.string(forKey: "OROT_TEST_SCENARIO") == "conversation-background-retention",
                  UUID(uuidString: token) != nil,
                  UIApplication.shared.applicationState == .background,
                  ownsShortLease(requestId) else { resolve(false); return }
            let name = CFNotificationName("com.orot.tests.conversation-background.\(token)" as CFString)
            CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name, nil, nil, true)
            resolve(true)
        }
    }
#endif

extension ConversationExecutionModule {
    #if OROT_TESTS && targetEnvironment(simulator)
        /// Read-only fixture access; the original UIKit lease must have been released.
        func continuedGrantWithoutShortLease(_ requestId: String) -> Any? {
            !nativeOwnership.hasShortLease(requestId) ? continued[requestId] : nil
        }

    #endif
}
