import UIKit

@MainActor
func makeRecordsSnapshotCover() -> UIView {
    let result = UIView()
    result.backgroundColor = .systemBackground
    result.isOpaque = true
    result.layer.zPosition = 1024
    result.isUserInteractionEnabled = true
    result.accessibilityViewIsModal = true
    result.isAccessibilityElement = false
    result.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    return result
}
