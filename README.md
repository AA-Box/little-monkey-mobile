# <img width="50" height="51" alt="LM-logo" src="https://github.com/user-attachments/assets/84651d01-f18b-4c49-b203-8d1b7e8f16b6" /> Little Monkey Mobile

Little Monkey Mobile is the iOS/Android companion for a user-owned Little Monkey desktop or homelab node. The node remains authoritative for models, provider credentials, workspaces, tools, approvals, and durable runs; the phone is a scoped controller and offline capture surface.

## Install

- **Android:** open the [newest release](https://github.com/AA-Box/little-monkey-mobile/releases/latest) on your phone, download the `.apk` and open it. Android asks once whether your browser may install apps. An update goes over the installed version and keeps your data.
- **iPhone and iPad:** Apple does not allow installing an app from a download, and the app is not in the App Store yet.

## Implemented client flows

- Pair by scanning or pasting the short code that the node shows, or the whole invitation as JSON. The app shows where the code leads before it connects. Remote requests are sequence-numbered and signed, and go only to the certificate that the code names. See [Pairing and the pinned certificate](#pairing-and-the-pinned-certificate).
- View node reachability, sessions, runs, event timelines, pending approvals, verified artifacts, saved workflows, and the local device audit trail.
- Approve or deny the exact operation digest, cancel a run, or engage the node kill switch only when the pairing grant contains that capability.
- Read without the node: the last lists of runs, chats, approvals and workflows, and every event timeline and artifact that was opened on the phone. Each of these views says that it is a saved copy and from when. See [Reading without the node](#reading-without-the-node).
- Queue chat, workflow, text, image, file, and foreground voice captures while offline. When the node is back, the queue waits until you send it; nothing in it runs by itself. Approvals, cancellations and the kill switch are never queued. File payloads are bounded, base64 encoded, and SHA-256 checked before they leave the phone.
- Keep the device secret in SecureStore. Persisted AsyncStorage data uses a versioned, validated envelope and rejects secret fields.
- Unpair locally even if the node is unreachable, while clearly warning when server-side revocation could not be confirmed.

The app includes a demo node so every screen and offline transition can be exercised without a server.

## Pairing and the pinned certificate

Little Monkey on the desktop shows the code under **Settings → Background agents → Remote handoff** once you create an invitation: as a QR code and as text to copy. It starts with `littlemonkey://pair/` and holds a version, the address and name of the node, a pairing handle, a token that works once, the SHA-256 of the node's certificate, and the time it expires. The invitation as JSON holds the certificate itself as well and is too large to scan; the app reads both.

- **The certificate comes over the connection.** The phone accepts it only if its SHA-256 is the one in the code. Any other certificate ends the TLS handshake, before the token or a signature is sent. The app compares the digest again when the answer arrives. The same check guards every later request.
- **No authority is asked.** A node may have a certificate that its owner made. Its host name is not compared, and an expired certificate is refused.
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

The current desktop remote-runner API already supports pairing, run lists/events, approvals, artifact reads, cancellation, and the global kill switch. Mobile chat/session browsing, saved-workflow launch, capture upload, and self-revocation use the versioned `/v1/remote/mobile/*` extension. A node that does not expose that extension returns an explicit “update the node” state; the client does not fabricate success.

Push delivery also needs an operator-selected push provider and a node-side notification bridge. Local foreground notifications work without a hosted Little Monkey service.

## Development

```sh
npm install
npm run validate
npm run export:ios
npm run export:android
```

`npm run validate` runs ESLint, TypeScript, and the protocol/storage/sync test suite. The Android part of the pinned connection has JUnit tests against a real TLS server in `modules/pinned-http/android/src/test`; they need no phone. The tests of its iOS part need a Mac: `python3 modules/pinned-http/ios/tests/run.py`. On GitHub, the workflow `native-apps.yml` runs both and builds the two apps whenever native code, packages or `app.json` change; it signs nothing. Expo exports prove both bundles can be generated; physical-device pairing, background notification behavior, pinned-certificate transport on each OS, signing, and app-store submission remain release gates that require real devices and publisher credentials.

Other scripts: `npm start` (Expo dev server), `npm run ios` / `npm run android` (build with the native module and run on a simulator/device), `npm run lint`, `npm run typecheck`, `npm test`, `npm run doctor` (`expo-doctor`).

## Releasing

The workflow `release.yml` looks at every change of `main`. When `version` in `app.json` has no release yet, it runs `npm run validate`, builds the Android app, signs it and publishes it as a release with that version. So a new version number is what makes a release. Pull requests that change the workflow get a test APK instead, signed with a key that exists only for that run.

It needs a signing key, once. Android accepts an update only when it is signed with the same key as the installed app, so keep the file and its password in a safe place outside this repository; nobody can replace them.

```sh
keytool -genkeypair -storetype PKCS12 -keystore little-monkey.p12 -alias little-monkey -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Little Monkey"
base64 -w0 little-monkey.p12 | gh secret set ANDROID_KEYSTORE_BASE64 --repo AA-Box/little-monkey-mobile
gh secret set ANDROID_KEYSTORE_PASSWORD --repo AA-Box/little-monkey-mobile
```

## Project structure

```
App.tsx                 Root component and providers
index.ts                Expo entry point
src/
  components/           Shared UI building blocks
  design/tokens.ts       Colors, spacing, radius, typography
  domain/types.ts        Shared domain/protocol types
  navigation/            Tab/stack navigation setup
  protocol/              Pairing, crypto, transport, and validation for talking to a node
  screens/               Home, Chat, Tasks, Capture, Pairing, Settings
  services/              Capture file handling, notifications, sync engine, offline reading
  state/AppProvider.tsx   App-wide state and orchestration
  storage/               Secure credential vault, local store, offline cache, storage security policy
  ui/components.tsx       Base UI primitives
modules/pinned-http/     Native HTTPS that accepts only the paired certificate (Kotlin, Swift)
__tests__/              Protocol, pairing, storage, and sync engine tests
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
