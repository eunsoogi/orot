@testable import Orot
import UIKit
import XCTest

final class AppChartFoundationIntegrationTests: OrotFailFastTestCase {
    @MainActor
    func testPlotUpdatesAndMountRetirement() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 320, height: 240)
        let controller = UIViewController()
        window.rootViewController = controller
        controller.view.frame = window.bounds
        window.isHidden = false
        defer { window.isHidden = true }
        let plot = AppHealthPlotView(frame: CGRect(x: 0, y: 0, width: 160, height: 130))
        plot.selectionEnabled = true
        plot.plotJSON = try sample(value: 70)
        controller.view.addSubview(plot)
        controller.view.layoutIfNeeded()
        let firstHost = try XCTUnwrap(controller.children.first)
        XCTAssertEqual(controller.children.count, 1)
        XCTAssertTrue(firstHost.view.superview === plot)
        XCTAssertTrue(plot.accessibilityElementsHidden)
        XCTAssertTrue(plot.isUserInteractionEnabled)
        XCTAssertEqual(barValue(plot), 70)
        plot.plotJSON = try sample(value: 85)
        XCTAssertTrue(controller.children.first === firstHost)
        XCTAssertEqual(barValue(plot), 85)
        plot.plotJSON = nil
        XCTAssertTrue(controller.children.isEmpty)
        XCTAssertNil(firstHost.view.superview)
        XCTAssertTrue(plot.coldOverviewDrawingSnapshot()["marks", default: []].isEmpty)
        plot.plotJSON = try sample(value: 90)
        let secondHost = try XCTUnwrap(controller.children.first)
        XCTAssertFalse(secondHost === firstHost)
        XCTAssertEqual(barValue(plot), 90)
        plot.removeFromSuperview()
        XCTAssertTrue(controller.children.isEmpty)
        XCTAssertNil(secondHost.view.superview)
        XCTAssertTrue(plot.coldOverviewDrawingSnapshot()["marks", default: []].isEmpty)
        controller.view.addSubview(plot)
        XCTAssertEqual(controller.children.count, 1)
        XCTAssertEqual(barValue(plot), 90)
    }

    @MainActor
    func testDecorationGradientUpdateAndReset() throws {
        let decoration = AppHealthDecoration(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        XCTAssertFalse(decoration.isUserInteractionEnabled)
        XCTAssertTrue(decoration.accessibilityElementsHidden)
        decoration.inkColor = .red
        decoration.decoration = ["kind": "conversationFade", "edge": "top", "stops": []]
        try draw(decoration)
        XCTAssertTrue(decoration.coldOverviewDrawingSnapshot()["marks", default: []].isEmpty)
        decoration.decoration = ["kind": "conversationFade", "edge": "top", "stops": [0.98, 0.78, 0.6]]
        try draw(decoration)
        XCTAssertEqual(decoration.coldOverviewDrawingSnapshot()["marks"]?.count, 1)
        decoration.decoration = nil
        decoration.inkColor = nil
        decoration.trackColor = nil
        try draw(decoration)
        XCTAssertTrue(decoration.coldOverviewDrawingSnapshot()["marks", default: []].isEmpty)
        decoration.inkColor = .green
        decoration.decoration = ["kind": "conversationFade", "edge": "bottom", "stops": [0.98, 0.78, 0.6]]
        decoration.frame.size = CGSize(width: 137, height: 67)
        try draw(decoration)
        XCTAssertEqual(decoration.coldOverviewDrawingSnapshot()["marks"]?.count, 1)
        XCTAssertFalse(decoration.isUserInteractionEnabled)
    }

    /// Exercise the real native draw path in a synthetic off-window context.
    /// Never read pixels, capture an image, or attach a raster as evidence.
    @MainActor
    private func draw(_ view: UIView) throws {
        let context = try XCTUnwrap(CGContext(data: nil, width: Int(view.bounds.width), height: Int(view.bounds.height),
                                              bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        UIGraphicsPushContext(context)
        defer { UIGraphicsPopContext() }
        view.draw(view.bounds)
    }

    @MainActor
    private func barValue(_ plot: AppHealthPlotView) -> Double? {
        let marks = plot.coldOverviewDrawingSnapshot()["marks"] as? [[String: Any]]
        return marks?.first { $0["kind"] as? String == "bar" }?["endY"] as? Double
    }

    private func sample(value: Double) throws -> NSString {
        let model: [String: Any] = [
            "kind": "bar", "x": [-0.5, 0.5], "xTicks": [["value": 0, "label": "1일"]],
            "rows": [["x": 0, "sourceX": "2035-01-01", "measured": [["seriesId": "steps", "y": value]]]],
            "lines": [], "series": [["id": "steps", "label": "걸음", "color": "#1b6fcf"]],
            "yFormat": ["kind": "number", "locale": "ko_KR", "suffix": "", "maximumFractionDigits": 0],
            "fontSize": 11, "labelColor": "#202020", "gridColor": "#888888", "background": "#ffffff",
            "plotBackground": "#ffffff", "pointFill": "#ffffff", "yAxisSide": "leading",
        ]
        return try XCTUnwrap(String(data: JSONSerialization.data(withJSONObject: model), encoding: .utf8)) as NSString
    }
}
