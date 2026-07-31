# <img width="50" height="51" alt="LM-logo" src="https://github.com/user-attachments/assets/84651d01-f18b-4c49-b203-8d1b7e8f16b6" /> Little Monkey Mobile

Little Monkey Mobile is the iOS/Android companion for a user-owned Little Monkey desktop or homelab node. The node remains authoritative for models, provider credentials, workspaces, tools, approvals, and durable runs; the phone is a scoped controller and offline capture surface.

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
