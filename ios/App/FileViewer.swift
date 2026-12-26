import UIKit
import AVKit
import QuickLook
import WebKit
import WebUITunnel
import UniformTypeIdentifiers

struct RemoteFile {
    let url: URL
    let name: String
    let path: String
    let start: Int
    let end: Int
    var ext: String { (name as NSString).pathExtension.lowercased() }
    var isHTML: Bool { ["htm", "html"].contains(ext) }
    var isMarkdown: Bool { ["markdown", "md"].contains(ext) }

    init?(url: URL, session: WebSession, start: Int = 0, end: Int = 0) {
        guard session.owns(url), ["/api/files/download", "/api/images/local"].contains(url.path),
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "path" })?.value,
              !path.isEmpty, path.utf8.count <= 8192 else { return nil }
        let name = ((path.removingPercentEncoding ?? path) as NSString).lastPathComponent
        guard ![".", "..", "", "/"].contains(name), !name.contains("\0") else { return nil }
        self.name = name
        self.url = url
        self.path = path
        self.start = max(0, start)
        self.end = max(self.start, end)
    }
}

// The scroll view gets its final bounds after the controller's layout pass.
// Wait for those bounds before sizing the image, including after a fold.
private final class FittedImageScrollView: UIScrollView, UIScrollViewDelegate {
    private let photo = UIImageView(frame: .zero)
    private var viewport = CGSize.zero

    init(_ picture: UIImage) {
        super.init(frame: .zero)
        contentInsetAdjustmentBehavior = .never
        maximumZoomScale = 6
        delegate = self
        photo.image = picture
        photo.contentMode = .scaleAspectFit
        addSubview(photo)
        let tap = UITapGestureRecognizer(target: self, action: #selector(zoom(_:)))
        tap.numberOfTapsRequired = 2
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = bounds.size
        guard size != viewport, size.width > 0, size.height > 0,
              let original = photo.image?.size, original.width > 0, original.height > 0 else { return }

        let zoom = max(minimumZoomScale, min(zoomScale, maximumZoomScale))
        let old = photo.frame.size
        let focus = CGPoint(x: old.width > 0 ? (contentOffset.x + viewport.width / 2) / old.width : 0.5,
                            y: old.height > 0 ? (contentOffset.y + viewport.height / 2) / old.height : 0.5)
        viewport = size
        setZoomScale(1, animated: false)
        let scale = min(size.width / original.width, size.height / original.height)
        let fitted = CGSize(width: original.width * scale, height: original.height * scale)
        photo.frame = CGRect(origin: .zero, size: fitted)
        contentSize = fitted
        setZoomScale(zoom, animated: false)
        centerPhoto()
        contentOffset = CGPoint(
            x: min(max(-contentInset.left, focus.x * contentSize.width - size.width / 2),
                   contentSize.width - size.width + contentInset.right),
            y: min(max(-contentInset.top, focus.y * contentSize.height - size.height / 2),
                   contentSize.height - size.height + contentInset.bottom))
    }

    private func centerPhoto() {
        let x = max(0, (bounds.width - contentSize.width) / 2)
        let y = max(0, (bounds.height - contentSize.height) / 2)
        contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { photo }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { centerPhoto() }

    @objc private func zoom(_ sender: UITapGestureRecognizer) {
        if zoomScale > 1 { setZoomScale(1, animated: true); return }
        let p = sender.location(in: photo)
        let size = CGSize(width: bounds.width / 3, height: bounds.height / 3)
        zoom(to: CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2,
                        width: size.width, height: size.height), animated: true)
    }
}

final class FileViewer: UIViewController, QLPreviewControllerDataSource {
    enum Input {
        case remote(RemoteFile)
        case inlineImage(String)
    }
    private let input: Input
    private let session: WebSession
    private let stage = UIView()
    private let errorView = FailureView()
    private let loading = UIActivityIndicatorView(style: .medium)
    private var download: Task<Void, Never>?
    private var localFile: URL?
    private var temporary: URL?
    private var image: UIImage?
    private var mode: UISegmentedControl?
    private var source: String?
    private var preview: HTMLPreview?
    private var player: AVPlayer?

    init(_ input: Input, session: WebSession) {
        self.input = input
        self.session = session
        super.init(nibName: nil, bundle: nil)
        if case .remote(let file) = input { title = file.name } else { title = "图片" }
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        download?.cancel()
        if let temporary { try? FileManager.default.removeItem(at: temporary) }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        player?.pause()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close,
            primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        let bar = UINavigationBar()
        bar.setItems([navigationItem], animated: false)
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)
        view.addSubview(stage)
        stage.translatesAutoresizingMaskIntoConstraints = false
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: safe.topAnchor),
            bar.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            stage.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            stage.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            stage.topAnchor.constraint(equalTo: bar.bottomAnchor),
            stage.bottomAnchor.constraint(equalTo: safe.bottomAnchor)
        ])
        loading.color = .codexBlue
        stage.fill(with: errorView)
        view.addSubview(loading)
        loading.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([loading.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                                     loading.centerYAnchor.constraint(equalTo: view.centerYAnchor)])
        load()
    }

    private func load() {
        errorView.isHidden = true
        loading.startAnimating()
        let input = input, session = session
        download?.cancel()
        download = Task { [weak self] in
            do {
                switch input {
                case .inlineImage(let encoded):
                    let data = await Task.detached(priority: .userInitiated) { Data(base64Encoded: encoded) }.value
                    guard let self, !Task.isCancelled else { return }
                    guard let data, data.count <= 25 * 1024 * 1024, let picture = UIImage(data: data) else {
                        throw URLError(.cannotDecodeContentData)
                    }
                    displayImage(picture)
                case .remote(let file):
                    let (url, response) = try await session.http.download(for: session.request(file.url))
                    guard let self, !Task.isCancelled else { return }
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.fileDoesNotExist) }
                    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                    temporary = dir
                    let dest = dir.appendingPathComponent(file.name)
                    try FileManager.default.moveItem(at: url, to: dest)
                    localFile = dest
                    try display(dest, file: file)
                }
                guard let self else { return }
                loading.stopAnimating()
                navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .action,
                    primaryAction: UIAction { [weak self] _ in self?.share() })
            } catch {
                guard !Task.isCancelled else { return }
                self?.loading.stopAnimating()
                self?.errorView.show(error.localizedDescription, title: "文件加载失败") { [weak self] in self?.load() }
            }
        }
    }

    private func share() {
        let item: Any
        if let localFile { item = localFile }
        else if let image { item = image }
        else { return }
        let sheet = UIActivityViewController(activityItems: [item], applicationActivities: nil)
        sheet.popoverPresentationController?.barButtonItem = navigationItem.rightBarButtonItem
        present(sheet, animated: true)
    }

    private func displayImage(_ picture: UIImage) {
        image = picture
        stage.fill(with: FittedImageScrollView(picture))
    }

    private func display(_ url: URL, file: RemoteFile) throws {
        let type = UTType(filenameExtension: file.ext)
        if type?.conforms(to: .image) == true, let picture = UIImage(contentsOfFile: url.path) {
            displayImage(picture)
        } else if type?.conforms(to: .audiovisualContent) == true {
            let video = AVPlayerViewController()
            player = AVPlayer(url: url)
            video.videoGravity = .resizeAspect
            video.player = player
            embed(video)
        } else if file.isMarkdown || file.isHTML || file.start > 0 ||
                    type?.conforms(to: .text) == true || ["json", "jsonl", "log", "toml", "yaml", "yml", "swift", "ts", "tsx", "py", "sh", "js", "rs"].contains(file.ext) ||
                    ["Dockerfile", "Makefile"].contains(file.name) {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let limit = 2 * 1024 * 1024
            let data = try handle.read(upToCount: limit + 1) ?? Data()
            source = String(decoding: data.prefix(limit), as: UTF8.self)
            if data.count > limit { source?.append("\n\n… 仅展示前 2 MiB，可使用分享按钮导出完整文件。") }
            if (file.isMarkdown || file.isHTML) && data.count <= limit {
                let segment = UISegmentedControl(items: ["预览", "源码"])
                segment.selectedSegmentIndex = file.start > 0 ? 1 : 0
                segment.addTarget(self, action: #selector(renderText), for: .valueChanged)
                navigationItem.titleView = segment
                mode = segment
            }
            renderText()
        } else if QLPreviewController.canPreview(url as NSURL) {
            let quickLook = QLPreviewController()
            quickLook.dataSource = self
            embed(quickLook)
        } else {
            errorView.show("可导出到其他应用查看。", title: "此格式暂不支持预览", button: "分享文件") { [weak self] in self?.share() }
        }
    }

    private func embed(_ child: UIViewController) {
        addChild(child)
        stage.fill(with: child.view)
        child.didMove(toParent: self)
    }

    @objc private func renderText() {
        children.forEach { $0.willMove(toParent: nil); $0.view.removeFromSuperview(); $0.removeFromParent() }
        stage.subviews.forEach { $0.removeFromSuperview() }
        preview?.stop()
        preview = nil
        guard let source, case .remote(let file) = input else { return }
        if mode?.selectedSegmentIndex == 0 && file.isHTML {
            let html = HTMLPreview(session: session, file: file, source: source)
            html.openLink = { [weak self] url in
                guard let self else { return }
                LinkViewer.open(url, from: self)
            }
            preview = html
            stage.fill(with: html.view)
            html.start()
            return
        }
        if mode?.selectedSegmentIndex == 0 && file.isMarkdown {
            embed(MarkdownPage(session: session, file: file, source: source))
            return
        }
        let text = UITextView()
        text.isEditable = false
        text.isFindInteractionEnabled = true
        text.textContainerInset = UIEdgeInsets(top: 18, left: 12, bottom: 24, right: 12)
        text.font = .monospacedSystemFont(ofSize: 14, weight: .regular)
        text.textColor = .label
        stage.fill(with: text)
        text.text = source
        guard file.start > 0 else { return }
        let string = source as NSString
        var pos = 0, line = 1
        while pos < string.length && line < file.start {
            pos = NSMaxRange(string.lineRange(for: NSRange(location: pos, length: 0)))
            line += 1
        }
        guard pos < string.length else { return }
        let start = pos
        while pos < string.length && line <= file.end {
            pos = NSMaxRange(string.lineRange(for: NSRange(location: pos, length: 0)))
            line += 1
        }
        let range = NSRange(location: start, length: pos - start)
        text.textStorage.addAttribute(.backgroundColor, value: UIColor.systemYellow.withAlphaComponent(0.3), range: range)
        DispatchQueue.main.async { text.scrollRangeToVisible(range) }
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { localFile == nil ? 0 : 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        localFile! as NSURL
    }
}
