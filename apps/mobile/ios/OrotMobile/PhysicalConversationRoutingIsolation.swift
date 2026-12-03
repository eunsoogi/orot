#if OROT_TESTS && OROT_PHYSICAL_BACKGROUND_ROUTING_TEST && !targetEnvironment(simulator)
    import Foundation
    import Security

    enum PhysicalConversationRoutingIsolation {
        private static let diagnosticID = "com.orot.mobile.background-routing-diagnostic"

        static func permitsLaunch() -> Bool {
            let bundle = Bundle.main
            let settings = UserDefaults.standard
            guard settings.string(forKey: "OROT_TEST_SCENARIO") == "conversation-background-retention",
                  settings.string(forKey: "OROT_TEST_BACKGROUND_ROUTING") == "1",
                  bundle.bundleIdentifier == diagnosticID,
                  bundle.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String] == ["\(diagnosticID).conversation.*"],
                  let prefix = bundle.object(forInfoDictionaryKey: "OrotRoutingDiagnosticAppIDPrefix") as? String,
                  prefix.range(of: #"^[A-Z0-9]{10}$"#, options: .regularExpression) != nil
            else { return false }

            // Query a fresh synthetic name before React opens its default Keychain.
            // The signed artifact check also requires the diagnostic group to be the only group.
            let probe = UUID().uuidString
            func accessStatus(_ group: String) -> OSStatus {
                SecItemCopyMatching([
                    kSecClass: kSecClassGenericPassword,
                    kSecAttrService: "orot.routing-isolation.\(probe)",
                    kSecAttrAccount: probe,
                    kSecAttrAccessGroup: group,
                    kSecMatchLimit: kSecMatchLimitOne,
                ] as CFDictionary, nil)
            }
            return accessStatus("\(prefix).\(diagnosticID)") == errSecItemNotFound &&
                accessStatus("\(prefix).com.orot.mobile") == errSecMissingEntitlement
        }
    }
#endif
