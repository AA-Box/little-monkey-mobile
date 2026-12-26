# <img width="50" height="51" alt="LM-logo" src="https://github.com/user-attachments/assets/84651d01-f18b-4c49-b203-8d1b7e8f16b6" /> Little Monkey Mobile

Little Monkey Mobile is the iOS/Android companion for a user-owned Little Monkey desktop or homelab node. The node remains authoritative for models, provider credentials, workspaces, tools, approvals, and durable runs; the phone is a scoped controller and offline capture surface.

## Install

- **Android:** open the [newest release](https://github.com/AA-Box/little-monkey-mobile/releases/latest) on your phone, download the `.apk` and open it. Android asks once whether your browser may install apps. An update goes over the installed version and keeps your data.
- **iPhone and iPad:** Apple does not allow installing an app from a download, and the app is not in the App Store yet.

## Implemented client flows

- Pair by scanning or pasting a versioned invitation. Remote requests are sequence-numbered and signed, and the client requires the invitation's pinned TLS certificate fingerprint unless the user explicitly enables the visible trusted-LAN development override.
- View node reachability, sessions, runs, event timelines, pending approvals, verified artifacts, saved workflows, and the local device audit trail.
- Approve or deny the exact operation digest, cancel a run, or engage the node kill switch only when the pairing grant contains that capability.
- Queue chat, workflow, text, image, file, and foreground voice captures while offline. File payloads are bounded, base64 encoded, and SHA-256 checked before they leave the phone.
- Keep the device secret in SecureStore. Persisted AsyncStorage data uses a versioned, validated envelope and rejects secret fields.
- Unpair locally even if the node is unreachable, while clearly warning when server-side revocation could not be confirmed.

The app includes a demo node so every screen and offline transition can be exercised without a server.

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

`npm run validate` runs ESLint, TypeScript, and the protocol/storage/sync test suite. Expo exports prove both bundles can be generated; physical-device pairing, background notification behavior, pinned-certificate transport on each OS, signing, and app-store submission remain release gates that require real devices and publisher credentials.

Other scripts: `npm start` (Expo dev server), `npm run ios` / `npm run android` (run on a simulator/device), `npm run lint`, `npm run typecheck`, `npm test`, `npm run doctor` (`expo-doctor`).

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
  services/              Capture file handling, notifications, sync engine
  state/AppProvider.tsx   App-wide state and orchestration
  storage/               Secure credential vault, local store, storage security policy
  ui/components.tsx       Base UI primitives
__tests__/              Protocol, storage, and sync engine tests
android/, ios/           Native projects (generated via `expo prebuild`; gitignored)
```

## Security boundary

- Provider keys, model files, and workspace secrets are never copied to mobile by default.
- Pairing grants are least-privilege and the client checks the required capability before queueing or executing an action.
- Remote artifacts are accepted only when identity, declared size, base64 content, and SHA-256 digest all agree.
- Offline work stays visibly queued until reachability and policy checks pass.
- There is no hosted Little Monkey relay. Use a user-owned LAN, VPN/Tailscale/ZeroTier route, SSH tunnel, or HTTPS endpoint.

## License

MIT — see [LICENSE](LICENSE).
