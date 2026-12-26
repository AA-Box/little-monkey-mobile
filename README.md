# <img width="50" height="51" alt="LM-logo" src="https://github.com/user-attachments/assets/84651d01-f18b-4c49-b203-8d1b7e8f16b6" /> Little Monkey Mobile

Little Monkey Mobile is the iOS/Android companion for a user-owned Little Monkey desktop or homelab node. The node remains authoritative for models, provider credentials, workspaces, tools, approvals, and durable runs; the phone is a scoped controller and offline capture surface.

## Implemented client flows

- Pair by scanning or pasting a versioned invitation. Remote requests are sequence-numbered and signed, and the client requires the invitation's pinned TLS certificate fingerprint unless the user explicitly enables the visible trusted-LAN development override.
- View node reachability, sessions, runs, event timelines, pending approvals, verified artifacts, saved workflows, and the local device audit trail.
- Approve or deny the exact operation digest, cancel a run, or engage the node kill switch only when the pairing grant contains that capability.
- Read without the node: the last lists of runs, chats, approvals and workflows, and every event timeline and artifact that was opened on the phone. Each of these views says that it is a saved copy and from when. See [Reading without the node](#reading-without-the-node).
- Queue chat, workflow, text, image, file, and foreground voice captures while offline. When the node is back, the queue waits until you send it; nothing in it runs by itself. Approvals, cancellations and the kill switch are never queued. File payloads are bounded, base64 encoded, and SHA-256 checked before they leave the phone.
- Keep the device secret in SecureStore. Persisted AsyncStorage data uses a versioned, validated envelope and rejects secret fields.
- Unpair locally even if the node is unreachable, while clearly warning when server-side revocation could not be confirmed.

The app includes a demo node so every screen and offline transition can be exercised without a server.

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
  services/              Capture file handling, notifications, sync engine, offline reading
  state/AppProvider.tsx   App-wide state and orchestration
  storage/               Secure credential vault, local store, offline cache, storage security policy
  ui/components.tsx       Base UI primitives
__tests__/              Protocol, storage, and sync engine tests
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
