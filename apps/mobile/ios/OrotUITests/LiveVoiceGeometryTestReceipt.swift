import XCTest

/// Decode the phase-specific UIKit observation used by the Live geometry tests.
enum LiveVoiceGeometryError: Error {
    case missingReceipt(String)
    case unavailable(phase: String, status: String, matchCount: Int?)
}

struct LiveVoiceGeometry: Decodable {
    struct Receipt: Decodable {
        let phase: String
        let geometry: LiveVoiceGeometry?
    }

    struct Target: Decodable {
        let frame: [String: Double]
        let visible: Bool

        func visibleFrame() throws -> CGRect {
            XCTAssertTrue(visible, "Native target was hidden or clipped")
            let result = try CGRect(x: XCTUnwrap(frame["x"]), y: XCTUnwrap(frame["y"]),
                                    width: XCTUnwrap(frame["width"]), height: XCTUnwrap(frame["height"]))
            XCTAssertFalse(result.isEmpty)
            return result
        }
    }

    let status: String
    let matchCount: Int?
    let window: Target?
    let surface: Target?
    let avatar: Target?
    let bubble: [Target]?
    let waveform: [Target]?

    func indicator(connecting: Bool) throws -> CGRect {
        let present = try XCTUnwrap(connecting ? bubble : waveform)
        XCTAssertEqual(present.count, 1)
        XCTAssertEqual((connecting ? waveform : bubble)?.count, 0)
        return try XCTUnwrap(present.first).visibleFrame()
    }
}
