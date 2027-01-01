# <img width="50" height="51" alt="LM-logo" src="https://github.com/user-attachments/assets/84651d01-f18b-4c49-b203-8d1b7e8f16b6" /> Little Monkey Mobile

Little Monkey Mobile is the iOS/Android companion for a user-owned Little Monkey desktop or homelab node. The node remains authoritative for models, provider credentials, workspaces, tools, approvals, and durable runs; the phone is a scoped controller and offline capture surface.

## Install

- **Android:** open the [newest release](https://github.com/AA-Box/little-monkey-mobile/releases/latest) on your phone, download the `.apk` and open it. Android asks once whether your browser may install apps. An update goes over the installed version and keeps your data.
- **iPhone and iPad:** Apple does not allow installing an app from a download, and the app is not in the App Store yet.

## First connection

1. In Little Monkey on the computer, open **Settings → Background and remote → Remote handoff** and configure the host.
2. Tick **chat** under **Mobile companion grants**, and what else the phone may do. Without this tick the phone can only watch runs. Above it, tick **approve** to allow actions from the phone, and **cancel** to stop an answer. Neither is ticked by default. Under **Allowed workspace IDs**, name the folder in which the chat works: then answers appear while they are written, and the actions they need appear in the chat. See [Workspace IDs](#workspace-ids).
3. Choose **Create invitation**. The QR code appears below the button; scan it with the app. Little Monkey 1.14.0 and earlier ask you to save a file first. The phone does not need that file, so you can delete it.
4. Once, create a task named `mobile-chat` on the computer. It decides which model answers, and has one parameter, `prompt`:

```yaml
version: 1
name: mobile-chat
target:
  ollama: "qwen3:8b"
workspace: /path/to/your/folder
permission_mode: manual
prompt: "{{prompt}}"
params:
  prompt: null
```

If one of these is missing, the app says which.

### Workspace IDs

A workspace ID is not a name you choose. It is `workspace-` and the first 24 characters of the SHA-256 of the folder's full path. Use the folder that the `mobile-chat` task names under `workspace`. Versions after 1.14.0 fill it in with **Add folder**. For older ones, on Linux:

```sh
printf 'workspace-%s\n' "$(printf %s "$(realpath /path/to/your/folder)" | sha256sum | cut -c1-24)"
```

Little Monkey 1.14.0 and earlier drop the workspace IDs of an invitation. If an invitation names only workspaces, no code appears at all. With those versions, also enter something under **Allowed run IDs**, for example `phone`. The phone can then chat, but an answer appears only once it is complete, and actions have to be allowed on the computer.

## What the app does

- **Chat.** Start chats and go on with them. An answer appears while the computer writes it, with the tools it uses. When a tool needs permission, you allow or deny it in the chat. You can stop an answer. The text of a file of up to 64 KB can go along with a message.
- **Activity.** Runs, what they did, the files they made, and every action that waits for an answer. An approval counts for the exact operation digest.
- **Workflows** that are saved on the computer can be started.
- **Captures.** Notes, pictures, files and voice notes are saved on the computer. File payloads are bounded, base64 encoded, and SHA-256 checked before they leave the phone. The chat cannot read them.
- **Without the computer.** The last lists and chats, and every run and file that was opened, stay readable, and say from when they are. See [Reading without the node](#reading-without-the-node). What you send waits, and nothing in it runs by itself: when the computer is back, you send it. Approvals, cancellations and the emergency stop are never kept for later.
- **Pairing** by scanning, pasting, or opening the code. See [Pairing and the pinned certificate](#pairing-and-the-pinned-certificate). The device secret is in SecureStore; persisted AsyncStorage data uses a versioned, validated envelope and rejects secret fields. Disconnecting works without the computer too, and says when it could not confirm the revocation.

## Pairing and the pinned certificate

Little Monkey on the desktop shows the code under **Settings → Background and remote → Remote handoff** once you create an invitation: as a QR code and as text to copy. It starts with `littlemonkey://pair/` and holds a version, the address and name of the node, a pairing handle, a token that works once, the SHA-256 of the node's certificate, and the time it expires. The invitation as JSON holds the certificate itself as well and is too large to scan; the app reads both.

- **The certificate comes over the connection.** The phone accepts it only if its SHA-256 is the one in the code. Any other certificate ends the TLS handshake, before the token or a signature is sent. The app compares the digest again when the answer arrives. The same check guards every later request.
- **No authority is asked.** A node may have a certificate that its owner made. Its host name is not compared, and an expired certificate is refused. The app reads the dates itself on Android and from iOS 18 on, so a slow certificate service of the system can not hold a request up; on older versions of iOS the request ends after ten seconds then.
- **Refused codes.** An expired or incomplete code, one that stays valid for more than an hour, one of another version, and one that does not lead to an HTTPS host never cause a connection. The node refuses a code that was used or whose token was changed, and the app shows its reason.
- **What the phone may do** is not in the short code. The node says so in its answer, over the pinned connection, and Settings lists it.

React Native cannot do this by itself: `fetch` has no access to the certificate. The native part is the local Expo module in `modules/pinned-http`, with `HttpsURLConnection` on Android and the Network framework on iOS, where `URLSession` would need an exception from App Transport Security for the whole app. Expo Go and the web build do not contain it. They connect to a node only with the visible switch for unpinned development transport, which a build with the module does not offer.

## Reading without the node

Lists and chats are part of the app's state in AsyncStorage: up to 200 runs and 200 sessions, and the newest 200 messages of each of the first 50 sessions, together at most 512 Ki characters. Timelines and artifacts are files in the app's cache directory, which no backup contains and which the system may empty when storage runs out.

- **Size.** At most 32 MiB and 200 copies, each at most 8 MiB. The least recently opened copies make room. Settings shows the use and can delete all of them.
- **No secrets.** Fields that name a credential are left out, and text with the shape of a known credential is replaced. An artifact is covered by its digest and cannot be changed, so one that seems to hold a credential is not kept. A credential without a recognizable name or shape cannot be found this way.
- **Checked when read.** Pairing, run, time, and shape must match, and an artifact's size and SHA-256 are verified again. A copy that fails is deleted and not shown.
- **Never instead of a refusal.** A copy is shown only when no answer arrives. When the node refuses, or an artifact fails its digest, you see that.
- **Deleted with the pairing.** Unpairing deletes every copy, also without the node. If the node removed the phone, the copies go as soon as the node says so.

After a restart the app does not assume that the node is there: every view is labelled until the node has answered.

## Node compatibility

The app speaks versions 1 and 2 of the remote protocol. A pairing keeps the version of its code, which is part of every signature.

- **One request at a time.** Every request has a number, and the node refuses one that is not higher than the last. Requests that are under way together can overtake each other, so `RemoteNodeTransport` sends the next one only after the answer to the last.
- **Live answers.** The node derives the name of a run from the chat and the prompt. `services/chatRun.ts` derives it in the same way and reads the events of the run. If the pairing does not name the workspace, the answer arrives in one piece.
- **Long answers.** Up to Little Monkey 1.14.0 a node looks at no more than the first 1,000 events of a run, and never puts a longer answer into the chat. The app then takes the answer from the events.
- **The chat before a prompt.** Up to Little Monkey 1.14.0 a node gives the model each prompt alone. `services/chatContext.ts` sends the last part of the chat along, at most 12,000 characters, and hides it again when the chat is read. Remove it when the node does this itself.

A node without the `/v1/remote/mobile/*` extension is told apart from one that is not reachable; the client does not fabricate success.

Push delivery also needs an operator-selected push provider and a node-side notification bridge. Local foreground notifications work without a hosted Little Monkey service.

## Development

```sh
npm install
npm run validate
npm run export:ios
npm run export:android
```

`npm run validate` runs ESLint, TypeScript, and the protocol/storage/sync test suite. The Android part of the pinned connection has JUnit tests against a real TLS server in `modules/pinned-http/android/src/test`; they need no phone. The tests of its iOS part need a Mac: `python3 modules/pinned-http/ios/tests/run.py`. On GitHub, the workflow `native-apps.yml` runs both and builds the two apps whenever native code, packages or `app.json` change; it signs nothing. Expo exports prove both bundles can be generated; physical-device pairing, background notification behavior, pinned-certificate transport on each OS, and app-store submission remain release gates that require real devices and publisher credentials.

Other scripts: `npm start` (Expo dev server), `npm run ios` / `npm run android` (build with the native module and run on a simulator/device), `npm run lint`, `npm run typecheck`, `npm test`, `npm run doctor` (`expo-doctor`).

The iOS app is built with Xcode 27, on GitHub with the image `xcode-27`, because from April 2027 Apple refuses apps that were made with an older one. An app that was made with it starts on iOS 27 only if it uses the scenes of UIKit, which Expo SDK 57 does not do by itself ([Expo's guide](https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md#staying-on-sdk-57-with-xcode-27)). `plugins/withScenes.js` turns that on. It also keeps the app from starting a second time when iOS has taken its scene away in the background, which [Expo does not do yet](https://github.com/expo/expo/issues/55145). From SDK 58 on Expo always uses scenes; then remove the package `expo-build-properties`, and once Expo has fixed that, the plugin and `SceneDelegate.swift` too.

## Releasing

The workflow `release.yml` looks at every change of `main`. When `version` in `app.json` has no release yet, it runs `npm run validate`, builds both apps, and signs the Android app and publishes it as a release with that version. So a new version number is what makes a release. Pull requests that change the workflow get a test APK instead, signed with a key that exists only for that run.

### Android

It needs a signing key, once. Android accepts an update only when it is signed with the same key as the installed app, so keep the file and its password in a safe place outside this repository; nobody can replace them.

```sh
keytool -genkeypair -storetype PKCS12 -keystore little-monkey.p12 -alias little-monkey -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Little Monkey"
base64 -w0 little-monkey.p12 | gh secret set ANDROID_KEYSTORE_BASE64 --repo AA-Box/little-monkey-mobile
gh secret set ANDROID_KEYSTORE_PASSWORD --repo AA-Box/little-monkey-mobile
```

### iOS

Everybody can read the runs of this repository, with their logs and files. So `release.yml` only builds the iOS app here, without a signature. The private repository [little-monkey-mobile-release](https://github.com/AA-Box/little-monkey-mobile-release) holds the keys for Apple, signs the app and uploads it. **Never add these keys to this repository.**

It needs a paid membership in the [Apple Developer Program](https://developer.apple.com/programs/). `scripts/ios_release.py` of the private repository makes the rest on your computer, without a Mac: the private key, the certificate, the profile and the six secrets. Run these commands in a checkout of that repository. If your login belongs to several teams, first choose the right one at the top right of App Store Connect; the helper changes nothing in another.

1. **Admin key.** In App Store Connect under [Users and Access → Integrations](https://appstoreconnect.apple.com/access/integrations/api) make a team key with the role **Admin** and download it. The command below takes the newest key from the download folder. Only this role may make certificates. It is needed for a minute and never becomes a secret.

   ```sh
   python3 scripts/ios_release.py prepare
   mv "$(ls -t ~/Downloads/AuthKey_*.p8 | head -n 1)" ~/little-monkey-ios-keys/admin/
   python3 scripts/ios_release.py get
   ```

   It asks for the issuer ID, which stands above the list of keys. Afterwards **revoke this Admin key** on the same page.

2. **Developer key.** Make a second team key there with the role **Developer**, which can upload but not publish, and download it.

   ```sh
   mv "$(ls -t ~/Downloads/AuthKey_*.p8 | head -n 1)" ~/little-monkey-ios-keys/upload/
   ```

3. **App.** Under [Apps](https://appstoreconnect.apple.com/apps) add a new app for iOS with the bundle ID `app.littlemonkey.mobile`, which step 1 has registered. Its name has to be free in the App Store; the SKU can be any text.
4. **Secrets.** This checks that everything fits together, and stops if the repository is not private:

   ```sh
   python3 scripts/ios_release.py set
   ```

For each release, once `release.yml` has built the version on `main`:

```sh
python3 scripts/ios_release.py sign check
python3 scripts/ios_release.py sign upload
```

`check` signs the app and lets Apple look at it without uploading it. `upload` asks first, puts it into App Store Connect and ends when Apple has processed it, which can take half an hour. Both take the newest iOS app of `main`, which is kept for 30 days. If there is none, for example because Android already has this version, they offer to build it. Apple takes every build number only once, so uploading the same version again needs a new build:

```sh
gh workflow run release.yml --repo AA-Box/little-monkey-mobile --ref main -f ios=true
```

The certificate and the profile are valid for a year. Afterwards rename the folder `~/little-monkey-ios-keys` and repeat the steps; unlike on Android, a new certificate can replace the old one. An app that is installed from the App Store does not notice.

**TestFlight.** An uploaded build can be tested without a review by up to 100 people who have a role in your App Store Connect team: add them to an internal group under **TestFlight**. A build stops working after 90 days. A public link for others needs a review of the first build.

**App Review.** Neither a public link nor the App Store is possible before a reviewer can use the app, and without a computer it shows only how to connect one. A code in the review notes does not help: it works once, for at most an hour, and the app refuses a longer one. The reviewer needs a node on the internet that makes a new code on demand, or a demo mode, which Apple has to agree to first.

**What Apple asks about the app.** `app.json` answers the question about encryption with no (`usesNonExemptEncryption`): the connection uses the TLS of iOS, and what the app computes itself, HMAC and SHA-256, only proves identity and integrity. The privacy manifest is put together from those of the packages when the pods are installed. A package that comes compiled is left out there, so `privacyManifests` in `app.json` holds what `expo-file-system` declares. The app sends nothing to its developers, so the answer to the privacy questions is **Data Not Collected**. `plugins/withoutPushEntitlement.js` removes the entitlement for push messages, which Expo adds and the app does not use; Apple may point that out by e-mail, and nothing has to be done.

## Edge to edge

Android 16 draws every app behind both system bars. `app.json` switches off the bar that Android would put behind its buttons, and `App.tsx` gives their icons the right color. Everything else follows from three things in `src/ui`: `TopBar` keeps clear of the status bar, `useBottomSpace()` keeps what stands at the bottom clear of the navigation bar and of the keyboard, and `Page` scrolls behind the navigation bar and lets its last line scroll clear of it. A new screen uses these and no fixed heights.

## Project structure

```
App.tsx                  Root component, fonts, system bars
index.ts                 Expo entry point
src/
  design/                Colors for light and dark, type, spacing, theme
  domain/types.ts        Shared domain/protocol types
  navigation/            The stack of screens
  protocol/              Pairing, crypto, transport, and validation for talking to a node
  screens/               Welcome (pairing), Activity, Run, Workflows, Captures, Settings
  screens/chat/          The chat, its composer, its messages and the menu
  services/              Live answers, chat context, offline reading, sync engine, captures, notifications
  state/                 App-wide state and orchestration, following an answer
  storage/               Secure credential vault, local store, offline cache, storage security policy
  ui/                    Shared components, insets, markdown, drawer, sheet
modules/pinned-http/     Native HTTPS that accepts only the paired certificate (Kotlin, Swift)
plugins/                 Changes of the generated iOS project (no push entitlement, scenes)
__tests__/               Chat, requests, pairing, storage, and sync engine tests
android/, ios/           Native projects (generated via `expo prebuild`; gitignored)
```

## Security boundary

- Provider keys, model files, and workspace secrets are never copied to mobile by default.
- Pairing grants are least-privilege and the client checks the required capability before queueing or executing an action.
- Remote artifacts are accepted only when identity, declared size, base64 content, and SHA-256 digest all agree.
- Work that was queued without the node stays visibly queued until you send it, and is sent only when reachability and policy checks pass.
- There is no hosted Little Monkey relay. Use a user-owned LAN, VPN/Tailscale/ZeroTier route, SSH tunnel, or HTTPS endpoint.

## License

MIT — see [LICENSE](LICENSE).
