# Privacy policy

_Last updated: 2026-12-04_

Time Tracker (Windows and Android; published as "Time Tracker for Notion") has no analytics, advertising or crash reporting. Its only server of its own is the sign-in and sync server described below; timer notifications on Android go through Google's Firebase Cloud Messaging.

## What the apps send, and to whom

- **Notion (api.notion.com).** When you sign in with Notion, you choose on Notion's own page which pages and databases the app may use. The apps then read those, and create and update time entries in them.
- **The sign-in and sync server (timetracker.wim.to; versions up to 1.8 use timetracker-signin.wim.to, the same server)**, a small Cloudflare Worker run for this app.
  - *Signing in:* it receives Notion's one-time sign-in code, or the app's renewal token when Notion asks the app to renew its sign-in, passes it to Notion together with the app's own secret, and returns Notion's answer (your new sign-in and the name of your Notion workspace). It does not keep these.
  - *Settings sync* (on unless you turn it off in Settings): it stores one copy of your synced settings: your workspaces (names, colours, Notion database IDs, property names, extra fields, presets with their names and default values), theme, language, date and time format, and the two Notion action switches. Not your time entries, not your Notion sign-in. To know whose settings they are, it asks Notion who your sign-in belongs to and files them under your Notion workspace ID and user ID. **Delete synced settings** in Settings removes the copy from the server and turns sync off on that device.
  - *Timer notifications* (only while settings sync is on): each phone gives the server its push address (a Firebase Cloud Messaging token), which it keeps under your Notion workspace ID and user ID, at most 10 per user. When you start, change or stop a timer on Windows, the PC sends the running timer (its Notion page ID, start time, description, workspace and project IDs) to the server, which passes it on to your phones through Firebase and does not keep it. Turning sync off, signing out or **Delete synced settings** removes the phone's push address.
  - It keeps no logs of its own. Cloudflare, which runs it, sees the requests like any web host does (for example your IP address), under [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- **Google Firebase Cloud Messaging** (Android, only while settings sync is on): delivers the timer notifications above. To get a push address, the Android app registers with Firebase, which sees your phone's app installation ID and IP address, under [Google's privacy policy](https://policies.google.com/privacy) and the [Firebase privacy information](https://firebase.google.com/support/privacy). The message itself carries the timer details above. No Firebase analytics or crash reporting is used.
- **Updates (Windows app only).** A few times a day the installed app asks GitHub (github.com) whether a newer Time Tracker release exists and, if so, downloads it from GitHub's release storage. It sends nothing about you or your data, only what any download sends (such as your IP address), under [GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- Nothing is sent anywhere else.
- Links you open from the app (for example a time entry in Notion) open in your browser or the Notion app, under Notion's privacy policy.

## What the apps store on your device

- **Your Notion sign-in** (the tokens Notion gave the app, and your workspace's name), encrypted: on Windows with Windows' own data protection (only your Windows user on that PC can read it); on Android with the Android Keystore (`EncryptedSharedPreferences`). If encryption is not available on a device, it is kept unencrypted in the app's private storage so the app keeps working. **Sign out** in Settings deletes it. An API key saved by an older version is deleted when you update.
- **Your settings**: workspaces (database IDs, property names, presets), the running timer, theme, language, window options, and whether settings sync is on.
- **Windows: which Notion account those workspaces belong to** (your Notion workspace ID and user ID, which the app asks Notion for when you sign in). If you sign in to a different Notion account on the same PC, the first account's settings (workspaces, presets, theme, language and formats) are kept aside in the same settings file and are not shown, used or synced until you sign in to that account again. They are never sent anywhere.
- **Android: which Notion account those workspaces belong to** (your Notion workspace ID and user ID), to keep accounts apart as on Windows. If you sign in to a different Notion account, the first account's settings are kept aside in the app's storage and are not shown, used or synced until you sign in to that account again. Like your other settings, they can be included in Android's backup.
- **Android, while settings sync is on:** Firebase's push address for the phone, and which one the server has. Never backed up.

Windows keeps this in `%APPDATA%\Time Tracker` (the Dev test build in `%APPDATA%\Time Tracker Dev`; versions up to 1.8 used `%APPDATA%\Time Tracker for Notion`, which is moved there on the first start after updating). Android keeps it in the app's private storage. Your Notion sign-in is excluded from Android's cloud backup and device-to-device transfer; your other settings can be included in Android's backup if you turned that on.

Uninstalling the Android app deletes everything. The Windows uninstaller keeps your settings folder, so a reinstall picks up where you left off; delete the folder above to remove them.

## Permissions (Android)

- **Internet**: to talk to Notion, the sign-in and sync server and, for timer notifications, Firebase.
- **Network state**, **wake lock** and **receive push messages** (`com.google.android.c2dm.permission.RECEIVE`): added by Firebase Cloud Messaging, to receive timer notifications from the PC.
- **Notifications** and a **foreground service**: to show the running timer with a Stop button while it runs.

If this changes, this file will be updated **before** the change is released.

Questions: open an issue at https://github.com/wim-to/time-tracker/issues.
