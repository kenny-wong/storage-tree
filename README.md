# Storage Tree

See what fills a disk, on this PC or on an Android phone, and clear it out. Browse a phone's photos and videos without File Explorer's wait, and copy files both ways.

**[Download for Windows](https://github.com/kenny-wong/storage-tree/releases/latest)** · Windows 10 or 11 (64-bit) · free, nothing leaves your PC

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/pc-dark.png">
  <img src="docs/images/pc.png" alt="A scanned drive: folders sorted by size on the left, and on the right a treemap whose boxes are sized by space and coloured by kind of file">
</picture>

## Quick guide

- [Install](#1-install)
- [See what fills this PC](#2-see-what-fills-this-pc)
- [Delete what you don't need](#3-delete-what-you-dont-need)
- [Scan a phone](#4-scan-a-phone)
- [Save phone files to this PC](#5-save-phone-files-to-this-pc)
- [Browse a phone's photos and files](#6-browse-a-phones-photos-and-files)

### 1. Install

1. Download `Storage-Tree-Setup-<version>.exe` from [Releases](https://github.com/kenny-wong/storage-tree/releases/latest) and run it. It installs for your Windows account only.
2. The installer isn't code-signed, so Windows may show "Windows protected your PC". Click **More info → Run anyway**.
3. Open **Storage Tree** from the Start menu or the desktop.

The installed app [updates itself](#updates) from 1.21.0 on. To update an older copy, run the newer installer over it once.

### 2. See what fills this PC

1. On **PC → Scan** (at the top right), press a **Scan** button in the middle of the window, click a drive, or type a folder and press **Scan**. Results fill in while it scans, and a bar shows how far it has got (the first scan of a single folder can’t tell, so its bar only moves).
2. Look for big boxes in the treemap: the biggest are at the top left, and the many small files of a folder share one striped box at the end. Click a folder to open it; **Back** above the treemap (or Alt+Left, or the mouse’s Back button) returns to where you were, and the path above the list takes you up. The list starts biggest first; click **Name**, **Size**, **Files** or **Modified** above it to sort by that instead (click again to reverse it), for example to find what changed most recently.
3. Switch between **Folders**, **Largest files** and **File types** above the treemap. Each shows the folder you have open.

The app keeps the last complete scan of this PC and of each phone (the four scanned most recently): they are still there when you use the other tabs or close, restart or update the app. They are saved on this PC only, in `%LOCALAPPDATA%\Storage Tree\scans` (names, sizes and dates, never what is in your files). The **Phone → Scan** tab shows the result of the phone that is connected, whether over USB or Wi-Fi. With no phone connected it is empty, and a phone's result comes back when you connect it again. The line above a result says when it was read. After an hour a warning at the top says it may be outdated, with a **Quick scan** button.

- **Quick scan:** looks only for what changed and takes a few seconds: files added, removed or renamed, and changes to files over 50 MB. A smaller file changed in place needs a full scan. It works for this PC and the phone, at any time.
- **Scan again:** reads everything afresh.

Striped boxes are many small files together. **Include protected folders** also reads folders only an administrator may open, so Windows may ask for permission after the scan. Nothing is changed.

### 3. Delete what you don't need

Right-click a file or folder (in the lists or the treemap), or use its **⋯** button, and choose **Move to Recycle Bin…**. The totals update without scanning again. **Show in Explorer** lets you look first.

![The Largest files list with a file's menu open: Show in Explorer and Move to Recycle Bin](docs/images/largest.png)

> [!WARNING]
> A phone has no Recycle Bin: there the choice is **Delete from phone…** and it can't be undone. The app says so before it deletes. Save what you want to keep first.

### 4. Scan a phone

1. Turn on USB debugging and connect the phone ([how](#phones)).
2. Choose **Phone → Scan** at the top right. Your phone and its storage appear by themselves, also when you plug it in later.
3. Press **Scan phone**.

![A scanned phone: space by kind at the top, then folders with coloured tags and a treemap](docs/images/phone.png)

The tags say what the usual folders hold:

| Tag colour | What it means |
|---|---|
| Blue | Your files: copy them to the PC before deleting |
| Orange | An app's files: clear them in the app or in Settings › Apps › Storage |
| Green | Safe to clear: made again when needed, or already deleted items |
| Grey | Holds other folders |

**Phone folders guide** explains the whole layout, and **Apps** lists the size of every app.

### 5. Save phone files to this PC

1. Right-click a phone file or folder, or use its **⋯** button, and choose **Save to PC…**.
2. Windows' folder window opens: go to the folder on this PC and choose it (or close the window to keep the folder shown). **Browse…** opens it again, and you can also type the folder.
3. Press **Save**.

<img src="docs/images/save.png" width="572" alt="The Save to this PC window: the phone folder, its size, the folder on this PC, Cancel and Save">

Progress shows at the top, with **Cancel** and, when it is done, **Show in Explorer**:

<img src="docs/images/copying.png" width="820" alt="A copy in progress: 2.70 of 4.28 GB at 260 MB/s">

Files already there with the same size are skipped, so you can save again to finish a stopped copy. Nothing is overwritten: a different file with the same name is kept and the new one saved as "name (2)". You can also drag a phone file from the list into Explorer.

### 6. Browse a phone's photos and files

Choose **Phone → Browse** at the top right. No scan is needed: folders open one at a time, with previews of photos and videos.

![A phone's Camera folder in the Browse tab: large previews of photos and videos grouped by day, one day given a star and a name, with places on the left and years and months down the scroll bar](docs/images/browse.png)

- **Open:** double-click a folder, picture or video. In the viewer, the arrow keys go to the next or previous one and the wheel zooms a picture. Videos play straight from the phone and can be wound on at once (Space plays and pauses, Shift+arrow keys jump 5 seconds). Documents and other pictures (such as HEIC), and any video this window can't play, open in their usual Windows program, through a copy on this PC; changes you make to such a copy don't go back to the phone.
- **Look:** **Large** and **Medium** tiles (with each file's size), **List** or **Details** (dates, sizes, dimensions, video lengths). Sort by any of them, show only pictures or videos, or type part of a name.
- **By year and month:** tick **Group by date** and, while sorted by date (as it starts, newest first), a folder is split under a heading for each day, and the scroll bar lists the years and months. Click one to go there, or drag along the bar; a label shows the day you are at. The date is the file’s own, as in the Modified column.
- **Name a day:** with **Group by date** ticked, click a day’s heading to give it a name, an icon (⭐, ❤️, 🎂 and others) or both. They show in the heading and while you drag along the scroll bar, for that date in every folder. They are kept on this PC only; nothing on the phone changes.
- **Select:** Ctrl and Shift clicks, or Ctrl+A. Right-click for **Save to PC…**, **Move to PC…**, **Rename…** (or F2) and **Delete from phone…**. Saving and moving open Windows' folder window to choose where the files go.
- **Copy or move to this PC by dragging:** drag any selection, folders too, onto a folder under **This PC** at the bottom left (your drives; Downloads, Pictures, Videos, Desktop, Documents and Music; and the folder you last saved into). Drives appear and disappear as you plug them in and out; a folder used last time is found again if its drive now has another letter. It copies at once; hold **Shift** as you drop to move instead. Clicking one of those folders offers the same for the selected items, and **Open in Explorer**. A single file can also be dragged straight into Explorer.
- **Move:** each file is deleted from the phone only after it is saved on the PC and its size checked, and folders left empty go too. A file skipped because the PC already has one of that name and size stays on the phone.
- **Copy to the phone:** drag files or folders from Explorer onto the list, or use **Copy from PC**. They go into the folder that is open. As with saving to the PC, nothing is overwritten: the same file already there is skipped and a different one of the same name is kept, with the new one saved as "name (2)". Copied photos and videos keep their dates and show in the phone's gallery.
- **New folder:** the **New folder** button, or right-click an empty part of the list.

A folder of 10,000 photos takes the phone a few seconds to list the first time. After that it shows at once, also after the app was closed, and is checked for changes in the background. A turning circle on an icon means its preview is on the way; a video the phone has no thumbnail of gets one made from the video itself. Previews already seen are kept on this PC (up to 600 MB), so a folder seen before needs nothing from the phone to show them. Opened copies are deleted after two days, unless you changed them. To delete it all yourself, remove `%LOCALAPPDATA%\Storage Tree\browse`.

## Phones

First, on the phone: **Settings → About phone** (on some phones **Software information** inside it) and tap **Build number** 7 times. This shows **Developer options** in Settings.

**USB (fastest)**

1. Developer options → turn on **USB debugging**.
2. Connect the cable and tap **Allow** on the phone.

**Wi-Fi** (Android 11 or later, phone and PC on the same network)

1. Developer options → turn on **Wireless debugging** and tap it.
2. In the app, press **Wi-Fi…**. The first time, tap **Pair device with pairing code** on the phone and type its address and code; the app then connects by itself.
3. Later, type the address shown at the top of Wireless debugging and press **Connect**.

<img src="docs/images/wifi.png" width="692" alt="The Phone over Wi-Fi window with its pairing and connecting steps">

A phone connected both ways shows once and uses USB. Phones are read through adb (Android Debug Bridge), which is much faster than File Explorer's connection and comes with the installer.

**What a phone scan can't see:** installed apps, their private data and Android's own files need root, so a scan covers shared storage (photos, videos, downloads, chat media and so on). A line after the scan says how much space that leaves out. Recent Android versions may also hide `Android/data` and `Android/obb`; the scan lists any place it could not read.

## If something doesn't work

| Problem | Try |
|---|---|
| "No phone found" | Turn on USB debugging, use a cable that carries data and choose "File transfer" if the phone asks; it shows by itself, or press **Refresh** |
| "The phone has not allowed this PC yet" | Unlock the phone and tap **Allow** on its "Allow USB debugging?" question |
| A scan says "Incomplete" | The connection dropped part way: check the cable and scan again |
| Some places could not be read | On a PC, use **Include protected folders**. On a phone, Android keeps them private to their apps |
| Wi-Fi won't connect | The port changes: type the address Wireless debugging shows now, not the pairing one |

The screenshots show made-up files.

## Running from the source

Windows 10/11 and [Node.js](https://nodejs.org/) 24 or later. No npm packages are needed to run it; Electron and electron-builder are only for the desktop app and its installer. For phones, install platform-tools (`winget install Google.PlatformTools`); the Android SDK's copy is found automatically, or set `ADB` to adb.exe.

```
npm start      # the app on http://127.0.0.1:8850 in a Chrome app window
npm run dev    # the same without opening Chrome, restarting when files change
npm test       # unit tests (Node's built-in test runner)
npm install    # once, before the two below
npm run app    # the desktop (Electron) version from the source, on port 8852
npm run dist   # the Windows installer in dist/ (draws the icon, copies this PC's adb), offered to the installed app; older installers in dist/ are deleted
npm run dist:win8   # a separate installer for Windows 8.1 (32-bit and 64-bit) in dist/win8/

npm run release          # builds and checks a release, sends nothing
npm run release:publish  # the same, then publishes it on GitHub

node scripts/screenshots.mjs   # retakes the pictures in docs/images (needs Chrome)
```

### Windows 8.1

`npm run dist:win8` makes `Storage-Tree-Setup-<version>-win8.exe` from the same code. To run on Windows 8.1 it uses Electron 22 and adb 33, neither of which gets security fixes any more, so use the ordinary installer on Windows 10 and 11. It does not update itself. For a phone, Windows 8.1 needs the Universal C Runtime update (KB2999226), which Windows Update installs.

### Updates

The installed app asks GitHub for a newer release when it starts, every hour, and when you press **Check for updates**. It downloads the installer by itself, checks its size and SHA-256 against the release, and then says the new version is ready. **Restart now** installs it silently and opens the app again, keeping your shortcuts; closing the app installs it too. Nothing about you or your files is sent. The Windows 8.1 build doesn't update itself.

A build of your own is offered the same way: `npm run dist` also puts the installer in the installed app's updates folder (`%LOCALAPPDATA%\Storage Tree\updates`). Raise the version first. `npm run dist -- --no-offer` builds without offering it.

## How it works

- `server.js`: a small HTTP server on 127.0.0.1 only; the API refuses other hosts and cross-site writes.
- `lib/scan-local.js`: walks a folder with many reads at once (`readdir` + `lstat`), not following links or junctions.
- `lib/scan-phone.js`: runs `find -H <folder> -print0 | xargs -0 stat -c '%f|%s|%Y|%n'` on the phone through `adb shell` and reads the lines as they arrive (a closing marker line tells a finished list from one cut off by a dropped connection, which is shown as incomplete); falls back to `du -a -k` on phones that can't.
- `lib/adb.js`: finds adb and parses `adb devices -l`, `df -k`, `dumpsys diskstats`, `adb pair`, `adb connect` and `adb mdns services`; merges a phone's USB and Wi-Fi entries by its serial number.
- `lib/tree.js`: the folder tree, totals, largest files and file types, and taking deleted entries out. Scans are kept in memory (the newest 3, plus the newest of each source, so the This PC and Phone tabs each go back to their own last scan).
- `lib/robocopy.js`: Windows' robocopy in list-only mode (`/L`, Unicode log): locked files by name without special rights, and the protected folders in backup mode (`/B`) from one PowerShell started with `-Verb RunAs`.
- `lib/remove.js`: the Recycle Bin (Windows' `SHFileOperation` through PowerShell), `rm -rf` on a phone, and removing the folders a move left empty (`find -depth -type d | xargs rmdir`, which refuses any folder that still holds something).
- `lib/pc-places.js`: this PC's Downloads, Pictures and other usual folders, read from Windows' "User Shell Folders", so folders moved to another drive or into OneDrive are found.
- `lib/browse.js`: lists one phone folder (`find -maxdepth 1 | stat`) and keeps the list; every action names an item of a list, never a path. Dimensions and video lengths come from Android's media index (`content query`).
- `lib/preview.js`: previews without reading whole files: the one inside a photo (EXIF, in the first 128 KB), then Android's own thumbnail (`.thumbnails/<id>.jpg`), then the whole picture when it is small. Many files are read by one `head -v`. A video Android has no thumbnail of gets one from the page, which opens it by ranges and draws one frame (`filmPreview()` in `public/browse.js`).
- `lib/browse-store.js`: the previews, folder lists and opened copies kept on this PC, and tidying them up.
- `lib/push.js`: copies from this PC to a phone. The page sends each file's bytes to the server, which writes them to a temporary file and sends them on with `adb push` under a hidden temporary name, renamed with `mv -n` (never over an existing file) once the size is checked. Videos are played from the phone through HTTP ranges served with `dd skip=… count=…`.
- `lib/pull.js` and `lib/tasks.js`: copies from a phone, one `adb pull` per file, a few at a time, each written under a temporary `storagetree-….part` name and renamed when complete; a PC name is held while a file is saved to it, so two phone files that become the same Windows name are both kept; background tasks with progress and cancel.
- `public/`: the page (plain HTML, CSS and ES modules); `treemap.js` is a squarified treemap layout drawn on a canvas, and `browse.js` the Browse tab, which draws only the tiles on screen. Dragging one phone file out uses Chrome's `DownloadURL` drag, which fetches the file from the phone as it is dropped; a drag of several items or folders is dropped on the page's own This PC folders, which start an `adb pull` copy (or move).
- `electron/`: the desktop app, running the same server in its own window (port 8851).
- `lib/app-update.js`: the installed app's own updates. It downloads a newer GitHub release into the updates folder (or finds one `scripts/offer-update.mjs` put there), offers it once its size and SHA-256 match, and starts it silently.
- `scripts/release.mjs`: builds the installer, checks that it holds what is committed and that the app starts, and publishes it with the notes from `docs/releases/<version>.md`. It stops unless everything is committed and pushed and the version is new.
- `scripts/screenshots.mjs`: runs the real server and page with a made-up drive and phone in headless Chrome and saves the pictures in `docs/images`.
