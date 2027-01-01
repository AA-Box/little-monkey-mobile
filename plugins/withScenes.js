const { readFileSync } = require('node:fs');
const { IOSConfig, withInfoPlist } = require('expo/config-plugins');
const { withBuildProperties } = require('expo-build-properties');

/**
 * An app that was made with Xcode 27 starts on iOS 27 only if it uses the scenes
 * of UIKit. Expo SDK 57 has them as an option, but starts the app a second time
 * when iOS brings it back with a new scene (expo/expo#55145). So the app uses
 * the class in `SceneDelegate.swift` instead of the one of Expo.
 *
 * What is added last to the Info.plist runs first.
 */
module.exports = function withScenes(config) {
  config = withInfoPlist(config, (config) => {
    const manifest = structuredClone(config.modResults.UIApplicationSceneManifest);
    manifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication[0].UISceneDelegateClassName = 'SceneDelegate';
    config.modResults.UIApplicationSceneManifest = manifest;
    return config;
  });
  config = withBuildProperties(config, { ios: { enableSceneSupport: true } });
  // Expo refuses a project that names another class, as it does from the second
  // `expo prebuild` on.
  config = withInfoPlist(config, (config) => {
    delete config.modResults.UIApplicationSceneManifest;
    return config;
  });
  return IOSConfig.XcodeProjectFile.withBuildSourceFile(config, {
    filePath: 'SceneDelegate.swift',
    contents: readFileSync(require.resolve('./SceneDelegate.swift'), 'utf8'),
    overwrite: true,
  });
};
