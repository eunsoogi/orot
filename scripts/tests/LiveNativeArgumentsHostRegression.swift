import Foundation

/// Every argument a voice tool declares reaches the app. The samples are built from the
/// declarations the model receives, so a new argument is checked without a change here.
@MainActor
extension LiveNativeToolRegistryHostRegression {
    private static let hangul = "\u{AC00}"

    /// The smallest value one declared schema allows, with `text` for free text.
    private static func sample(_ schema: [String: Any], text: String) -> Any {
        if let choices = schema["enum"] as? [String] {
            return choices[0]
        }
        switch schema["type"] as? String {
        case "string": return text
        case "integer", "number": return 1
        case "boolean": return true
        case "array": return [sample(schema["items"] as? [String: Any] ?? [:], text: text)]
        case "object": return properties(schema).mapValues { sample($0, text: text) }
        default: preconditionFailure("a declared type without a sample: \(schema)")
        }
    }

    private static func properties(_ schema: [String: Any]) -> [String: [String: Any]] {
        schema["properties"] as? [String: [String: Any]] ?? [:]
    }

    private static func json(_ value: Any, escaped: Bool = false) -> String {
        let text = String(decoding: try! JSONSerialization.data(withJSONObject: value), as: UTF8.self)
        return escaped ? text.replacingOccurrences(of: hangul, with: #"\uac00"#) : text
    }

    static func checkDeclaredArguments() {
        let searches = ["tools": ["public-web-search", "europe-pmc-publication-search"].map { ["name": $0] }]
        let catalogs = [LiveCommonToolCatalog.v3, .v4] +
            ["common-tools-v5", "common-tools-v6"].map { LiveCommonToolCatalog.named($0, requested: searches)! }
        var refused: [String] = [], checked = 0
        for catalog in catalogs {
            guard let registry = LiveNativeToolRegistry(admission: admission(catalog: catalog)) else {
                preconditionFailure("\(catalog.policy) registers")
            }
            func accepts(_ name: String, _ arguments: String) -> Bool {
                let call: [String: Any] = ["type": "function_call", "name": name, "call_id": "fc_1", "arguments": arguments]
                return registry.request(call, owner: owner, delegationID: "d1", responseID: "r1")?.canonicalArguments == arguments
            }
            func expect(_ name: String, _ label: String, _ arguments: String, accepted: Bool = true) {
                checked += 1
                if accepts(name, arguments) != accepted {
                    refused.append("\(catalog.policy) \(name) \(label)")
                }
            }
            for tool in catalog.descriptors {
                let name = tool["name"] as! String, declared = properties(tool["parameters"] as! [String: Any])
                precondition(!declared.isEmpty, "\(name) declares arguments")
                for (key, schema) in declared {
                    expect(name, key, json([key: sample(schema, text: "synthetic")]))
                    // The tools accept up to 1,000 characters; JSON may escape each one.
                    let long = [key: sample(schema, text: String(repeating: hangul, count: 1000))]
                    expect(name, "\(key), 1,000 characters", json(long))
                    if schema["type"] as? String == "string" {
                        expect(name, "\(key), 1,000 escaped characters", json(long, escaped: true))
                    }
                }
                let all = declared.mapValues { sample($0, text: String(repeating: hangul, count: 200)) }
                expect(name, "all arguments", json(all))
                expect(name, "all arguments, escaped", json(all, escaped: true))
                expect(name, "undeclared argument", json(all.merging(["undeclared": "x"]) { $1 }), accepted: false)
                expect(name, "over the limit", json([declared.keys.first!: String(repeating: "x", count: 16 * 1024)]), accepted: false)
            }
        }
        for item in refused.sorted() {
            print("differs: \(item)")
        }
        precondition(refused.isEmpty, "native accepts exactly the declared arguments")
        print("declared arguments: \(checked) checks over \(catalogs.count) catalogs")
    }
}
