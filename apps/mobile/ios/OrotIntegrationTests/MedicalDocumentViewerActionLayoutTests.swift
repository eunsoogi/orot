@testable import Orot
import UIKit
import XCTest

final class MedicalDocumentViewerActionLayoutTests: XCTestCase {
    private let bounds = CGRect(x: 0, y: 0, width: 880, height: 760)
    private let safe = CGRect(x: 0, y: 34, width: 880, height: 710)

    func testMeasuredLeftAndRightLanesKeepTargetsOutOfTheDocumentViewport() throws {
        for side in [MedicalDocumentViewerActionLayout.Side.left, .right] {
            let layout = try XCTUnwrap(make(side))
            let viewport = layout.body(in: safe)
            XCTAssertTrue(layout.directFits(3, captionHeight: 28))
            XCTAssertEqual(viewport.width, 808)
            XCTAssertEqual(viewport.height, safe.height)
            for index in 0 ..< 3 {
                let frame = layout.slot(index)
                XCTAssertTrue(layout.lane.contains(frame))
                XCTAssertFalse(frame.intersects(viewport))
                XCTAssertEqual(frame.width, 48)
                XCTAssertEqual(frame.height, 48)
            }
        }
    }

    func testShortDockedOverlapKeepsTheSameSideWithDirectPages() throws {
        let keyboard = CGRect(x: 750, y: 100, width: 130, height: 660)
        let layout = try XCTUnwrap(make(.right, keyboard: keyboard))
        XCTAssertEqual(layout.side, .right)
        XCTAssertFalse(layout.directFits(3, captionHeight: 28))
        XCTAssertTrue(layout.directFits(1, captionHeight: 0))
        XCTAssertFalse(layout.slot(0).intersects(keyboard))
        let compressed = try XCTUnwrap(make(.right, keyboard: CGRect(x: 750, y: 89, width: 130, height: 671)))
        XCTAssertEqual(compressed.side, .right)
        XCTAssertEqual(compressed.lane.height, 47)
        XCTAssertFalse(compressed.directFits(1, captionHeight: 0))
        let noFit = try XCTUnwrap(make(.right, keyboard: CGRect(x: 750, y: 85, width: 130, height: 675)))
        XCTAssertEqual(noFit.lane.height, 43)
        XCTAssertEqual(noFit.side, .right)
        XCTAssertTrue(try XCTUnwrap(make(.left, keyboard: keyboard)).directFits(3, captionHeight: 28))
    }

    func testNoReceiptOrUsableLaneCannotReplaceTheAccessibleFallback() {
        XCTAssertNil(make(.left, receipt: ""))
        XCTAssertNotNil(make(.right, width: 47))
        XCTAssertNil(make(.right, width: 43))
        XCTAssertNil(make(.left, mountedX: 816))
        XCTAssertNil(make(.right, mountedX: 870))
    }

    private func make(
        _ side: MedicalDocumentViewerActionLayout.Side, receipt: String = "synthetic-attached-rail",
        width: CGFloat = 48, mountedX: CGFloat? = nil, keyboard: CGRect? = nil,
    ) -> MedicalDocumentViewerActionLayout? {
        let x = mountedX ?? (side == .left ? 16 : 816)
        return MedicalDocumentViewerActionLayout(
            receipt: receipt, side: side,
            mounted: CGRect(x: x, y: 42, width: width, height: 670),
            bounds: bounds, safe: safe, verticalSafe: safe, keyboard: keyboard, target: 48,
        )
    }
}
