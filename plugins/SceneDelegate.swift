internal import Expo
import UIKit

/// iOS can take the scene of an app in the background away to save memory. When
/// somebody opens the app again, it gets a new one. Expo would then start the
/// whole app once more, next to the one that still runs. This keeps the window
/// of the running app and puts it into the new scene.
@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
      let window = (UIApplication.shared.delegate as? AppDelegate)?.window else {
      // The first scene. Expo makes the window and starts the app in it.
      super.scene(scene, willConnectTo: session, options: connectionOptions)
      return
    }
    self.window = window
    window.windowScene = windowScene
    window.makeKeyAndVisible()
    // The link of a pairing code reaches the app as if it had been open.
    self.scene(scene, openURLContexts: connectionOptions.urlContexts)
  }

  override func sceneDidDisconnect(_ scene: UIScene) {
    // The app delegate still has the window. Without this it would stay in a
    // scene that is gone. A newer scene may have taken it already.
    if window?.windowScene === scene {
      window?.windowScene = nil
    }
    super.sceneDidDisconnect(scene)
  }
}
