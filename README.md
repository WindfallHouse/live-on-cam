# Live & On Cam

See at a glance which of your favorite adult cam performers are live, and get a notification when they come online. A native, free, private, open source Mac application.

Currently supports CAM4, Chaturbate, MyFreeCams and CamSoda. More to come!

## Features

- Online, active, quiet and inactive cams, refreshed on the schedule you set.
- Live previews of the streaming cam.
- Notifications when a cam comes online, which can be grouped, paused for a while, or kept generic for privacy.
- Opens cams in the browser you choose, in a private window if you like.
- Import and export your list of favorite cams.
- A host of privacy features, including Touch ID, encryption, blurring visuals and more.

## Respect

Don't miss out when your favorite performer comes online. Live & On Cam shows you who is online right now. The app does not stream, play or record anything. When you select a live cam, it opens in your browser of choice on the cam provider's website.

We deeply respect performers and support their success, so we send you to the source. Have fun, chat it up and don't forget to tip!

## Made for fun

A free project, made for fun. No cost, no ads, no account, no subscription. It comes as is, without warranty.

Intended for adults; you are responsible for following the laws where you live and each site's terms. Live & On Cam is an independent tool, not endorsed by any cam site, and does not host or own any adult content. The authors may hold affiliate accounts with some sites (see Privacy). Sites can change or block access at any time, and the app may stop working for a site.

## Install

1. Open the [latest release](../../releases/latest) and download the disk image (`.dmg`). You need a Mac with an Apple silicon chip (M1 or later) and macOS 13 or later.
2. Open it and drag **Live & On Cam** into your Applications folder.
3. Open **Live & On Cam** from Applications. macOS will say it cannot verify the app. That is expected: the app is free and not signed with a paid Apple certificate. Click **Done** (not "Move to Trash").

   ![macOS says Apple could not verify the app; click Done](site/shots/install-1.png)
4. Open **System Settings**, then **Privacy & Security**, and scroll down to the **Security** section. Next to the message about Live & On Cam, click **Open Anyway**, then enter your Mac password.

   ![Privacy & Security with the Open Anyway button](site/shots/install-2.png)
5. Click **Open** when macOS asks once more. You only do this the first time.
6. macOS may ask for your authorization (Touch ID or your login password) so the app can add its encryption key to your Keychain. If it does, choose **Always Allow**.

   ![The Keychain question; choose Always Allow](site/shots/install-3.png)

If you open the app from the disk image or your Downloads folder, it offers to move itself to Applications. Say yes: an app in Applications can update itself.

### Why the extra steps?

Apple's own certificate costs a yearly fee, and this is a free project, so the app is not signed with a paid Apple certificate. macOS therefore asks you to approve it once. The source code is public if you want to check what it does.

### Updates

Once a day the app asks GitHub which version is newest (it sends nothing about you or your cams; Settings > Updates can turn this off). If a newer version exists, a banner says so. Nothing installs until you press **Update**. The app then downloads the new version, checks its checksum and signature, replaces itself and restarts. If the new version does not start, the old one is put back.

After the restart, macOS asks once for your login password so the updated app can open its encryption key in your Keychain. Type it and choose **Always Allow**. This happens once after each update, not on every launch: the app is signed without a paid Apple developer account, so macOS treats each new version as a new app for the Keychain. The update window says so while it downloads.

### Uninstall

Use **Uninstall Live & On Cam** in the app menu. It asks whether to remove only the app (your cams and settings stay on your Mac) or the app and its data. Cam lists you exported are never touched. Dragging the app to the Trash also works and leaves the data.

## Privacy

Private by design. Your cams, history and settings are stored encrypted on your Mac, and the key stays in your Keychain. Lock the app with Touch ID, blur previews until you hover, blur the whole app when you switch away, and hide the window from screen sharing and recordings.

- No accounts, no analytics, no tracking.
- The app contacts only the cam sites you have saved and their image servers, to see who is online and to show previews (previews can be switched off in Settings), and GitHub, to check once a day for a new version (this can be switched off too).
- The cam sites and GitHub see your internet address when the app asks them, as they would if you visited them.
- Some sites reply with a status per cam; others provide a full list of all cams that are live at the moment, and the app downloads that list and updates the cams on your list. Access to check cams is public for some sites and requires an affiliate ID for others. The authors may hold affiliate accounts, which is how the app gets approved access to their data feeds.
- **Affiliate links.** Links that open cams may include the authors’ affiliate code, which can earn them a commission at no cost to you. The code is the same for everyone and carries nothing about you; it does not change what you see or pay.
- Updates install only when you click Update.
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
