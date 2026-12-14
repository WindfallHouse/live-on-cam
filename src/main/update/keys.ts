// The update keys this build trusts: Ed25519 public keys as 64 hex characters, newest first. The matching private key
// lives only on the owner's Mac and in the password manager (docs/design-release-3-4.md). Made with "Make Update Key.command"
// on 2026-12-14. With no key listed, an app cannot install updates.
// To rotate: ship a release signed by a current key that lists the new key as well, then drop the old one later.
export const UPDATE_PUBLIC_KEYS: readonly string[] = [
  'be980a20aa98f1d19723a4bec042b6736d4c58c3419d2b58889f86a4065cd739',
];
