import UIKit
import Capacitor

private let maxIncomingBookBytes = 50 * 1024 * 1024

@objc(RwmNativePlugin)
public class RwmNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public static let shared = RwmNativePlugin()

    public let identifier = "RwmNativePlugin"
    public let jsName = "RwmNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "consumeLaunchFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSystemBarStyle", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setReadingFullscreen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "minimizeApp", returnType: CAPPluginReturnPromise),
    ]

    private var pendingPayload: [String: Any]?

    func deliverIncomingFile(url: URL) {
        // Acquire security scope synchronously before returning to UIKit
        let accessing = url.startAccessingSecurityScopedResource()
        DispatchQueue.global(qos: .userInitiated).async {
            defer {
                if accessing {
                    url.stopAccessingSecurityScopedResource()
                }
            }

            let fileName = url.lastPathComponent
            var payload: [String: Any]
            do {
                let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
                if let fileSize = attrs[.size] as? NSNumber, fileSize.intValue > maxIncomingBookBytes {
                    payload = [
                        "name": fileName,
                        "error": "文件体积超过 50 MB，无法导入。",
                    ]
                } else {
                    let data = try Data(contentsOf: url, options: .mappedIfSafe)
                    if data.count > maxIncomingBookBytes {
                        payload = [
                            "name": fileName,
                            "error": "文件体积超过 50 MB，无法导入。",
                        ]
                    } else {
                        payload = [
                            "name": fileName,
                            "base64": data.base64EncodedString(),
                        ]
                    }
                }
            } catch {
                payload = [
                    "name": fileName,
                    "error": "无法读取外部书籍文件，请确认文件完整后重试。",
                ]
            }

            DispatchQueue.main.async {
                if self.hasListeners("incomingRwmFile") {
                    self.notifyListeners("incomingRwmFile", data: payload)
                } else {
                    self.pendingPayload = payload
                }
            }
        }
    }

    @objc func consumeLaunchFile(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let payload = self.pendingPayload ?? [:]
            self.pendingPayload = nil
            call.resolve(payload)
        }
    }

    @objc func setSystemBarStyle(_ call: CAPPluginCall) {
        let theme = call.getString("theme") ?? "parchment"
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController as? CAPBridgeViewController else {
                call.resolve()
                return
            }
            if theme == "night" {
                vc.statusBarStyle = .lightContent
                let darkBg = UIColor(red: 15.0 / 255.0, green: 30.0 / 255.0, blue: 26.0 / 255.0, alpha: 1.0)
                vc.webView?.isOpaque = false
                vc.webView?.backgroundColor = darkBg
                vc.webView?.scrollView.backgroundColor = darkBg
            } else {
                vc.statusBarStyle = .darkContent
                let lightBg = theme == "xuan"
                    ? UIColor(red: 250.0 / 255.0, green: 250.0 / 255.0, blue: 248.0 / 255.0, alpha: 1.0)
                    : UIColor(red: 244.0 / 255.0, green: 241.0 / 255.0, blue: 232.0 / 255.0, alpha: 1.0)
                vc.webView?.isOpaque = false
                vc.webView?.backgroundColor = lightBg
                vc.webView?.scrollView.backgroundColor = lightBg
            }
            vc.setNeedsStatusBarAppearanceUpdate()
            call.resolve()
        }
    }

    @objc func setReadingFullscreen(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async {
            if let vc = self.bridge?.viewController as? CAPBridgeViewController {
                vc.isStatusBarVisible = !enabled
                vc.setNeedsStatusBarAppearanceUpdate()
            }
            call.resolve()
        }
    }

    @objc func minimizeApp(_ call: CAPPluginCall) {
        call.resolve()
    }
}

class BanduBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(RwmNativePlugin.shared)
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?
    private var handledLaunchURL: URL?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if let url = launchOptions?[.url] as? URL, url.isFileURL {
            handledLaunchURL = url
            RwmNativePlugin.shared.deliverIncomingFile(url: url)
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
    }

    func applicationWillTerminate(_ application: UIApplication) {
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        if url.isFileURL {
            if handledLaunchURL == url {
                handledLaunchURL = nil
            } else {
                RwmNativePlugin.shared.deliverIncomingFile(url: url)
            }
        }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}
