// Photographs pages in Apple's own WebKit, the engine of the Safari on this Mac, as the screen would show them.
//
// Why not Playwright's WebKit: its screenshots are drawn in software, which cannot draw backdrop-filter,
// so a photo behind a blurred label or button comes out blank, black or as noise while real Safari shows it. Here each
// page loads in an off-screen window with no stored data, and the window is saved as the window server composites it.
//
//   swiftc -target "$(uname -m)-apple-macos13.0" -O scripts/safari-shots.swift -o /tmp/safari-shots
//   /tmp/safari-shots 390 844 <folder> "https://mapltoursbahamas.com/?mapl_internal=1" https://mapltoursbahamas.com/gifts ...
//
// mapl_internal=1 on the first page keeps the visit out of the analytics (lib/internal-traffic). It is a Mac's WebKit at
// a phone's width, not an iPhone. Nothing on the site uses this file.
import AppKit
import WebKit

let args = CommandLine.arguments
if args.count < 5 || Double(args[1]) == nil || Double(args[2]) == nil {
  print("usage: safari-shots <width> <height> <folder> <url> [<url> ...]")
  exit(1)
}
let w = Double(args[1])!
let h = Double(args[2])!
let folder = args[3]
var urls = Array(args[4...])

final class Runner: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var current = ""

  func applicationDidFinishLaunching(_ n: Notification) {
    let conf = WKWebViewConfiguration()
    conf.websiteDataStore = .nonPersistent()
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: w, height: h), configuration: conf)
    web.navigationDelegate = self
    // Off screen a page counts as hidden and holds its entrance animations: let it run as one being looked at.
    if web.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) { web.setValue(false, forKey: "windowOcclusionDetectionEnabled") }
    window = NSWindow(contentRect: NSRect(x: -4000, y: 200, width: w, height: h), styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = web
    window.orderFrontRegardless()
    next()
  }

  func next() {
    guard !urls.isEmpty else { NSApp.terminate(nil); return }
    current = urls.removeFirst()
    guard let url = URL(string: current) else { print("not an address:", current); next(); return }
    web.load(URLRequest(url: url))
  }

  func webView(_ v: WKWebView, didFinish nav: WKNavigation!) { DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { self.shoot() } }
  func webView(_ v: WKWebView, didFail nav: WKNavigation!, withError e: Error) { print("failed", current, e.localizedDescription); next() }
  func webView(_ v: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError e: Error) { print("failed", current, e.localizedDescription); next() }

  func shoot() {
    let path = URL(string: current)!.path
    let name = path.isEmpty || path == "/" ? "_home" : path.replacingOccurrences(of: "/", with: "_")
    if let image = CGWindowListCreateImage(.null, .optionIncludingWindow, CGWindowID(window.windowNumber), [.boundsIgnoreFraming, .bestResolution]) {
      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
      let file = folder + "/" + String(Int(w)) + name + ".png"
      do { try png?.write(to: URL(fileURLWithPath: file)); print("saved", file) } catch { print("not saved", file, error.localizedDescription) }
    } else { print("no picture", current) }
    next()
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let runner = Runner()
app.delegate = runner
app.run()
