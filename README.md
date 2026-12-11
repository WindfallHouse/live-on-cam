# Live & On Cam

See at a glance which of your favorite adult cam performers are live, and get a notification when they come online. A native, free, private, open source Mac application.

Currently supports CAM4, Chaturbate and MyFreeCams.

Your list and settings stay on your Mac, encrypted, and the key stays in your Keychain. There are no accounts and no analytics. The app does not stream, play or record anything: it shows who is online and opens the cam in your browser on the cam site.

A free project, made for fun. It comes as is, without warranty. Intended for adults; you are responsible for following the laws where you live and each site's terms. Live & On Cam is an independent tool, not affiliated with or endorsed by any cam site, and does not host or own any adult content.

## Download and install

1. Open the [latest release](../../releases/latest) and download the disk image (`.dmg`).
2. Open it and drag **Live & On Cam** into your Applications folder.
3. Open **Live & On Cam** from Applications. macOS will say it cannot verify the app. That is expected: the app is free and not signed with a paid Apple certificate. Click **Done** (not "Move to Trash").
4. Open **System Settings**, then **Privacy & Security**, and scroll down to the **Security** section. Next to the message about Live & On Cam, click **Open Anyway**, then enter your Mac password.
5. Click **Open** when macOS asks once more. You only do this the first time.
6. On initial launch and on update, macOS should ask for your authorization (via TouchID or login password) so the app can add/update its encryption key in your Keychain. Choose **Always Allow**.

To remove the app, use **Uninstall Live & On Cam** in the app menu. It can also remove the app's data.

## Privacy

- Your list and settings are stored on your Mac, encrypted. The key is kept in your Keychain.
- No accounts, no analytics, no tracking.
- The app contacts only the cam sites you have saved, to see who is online and to show thumbnails (thumbnails can be switched off in Settings), and GitHub, to check for a new version (this can be switched off too).
- Your list is never sent to the author or anyone else.

<details>
<summary>For developers</summary>

Needs Node.js 24 and a Mac for packaging.

```bash
npm ci
npm run build
npm start
```

`npm run typecheck` and `npm test` check the code. `node scripts/package-mac.mjs` packages the app into `.package/`.

</details>

## Found a bug?

Open an issue. Please do not include your list of cams. For security problems, see [SECURITY.md](SECURITY.md).

## License

MIT, see `LICENSE`. This is the license for the code. The terms of use shown inside the app are a separate document.
