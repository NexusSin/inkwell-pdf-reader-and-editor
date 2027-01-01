# Installing Morax

Every release on the [Releases page](https://github.com/NexusSin/inkwell-pdf-reader-and-editor/releases/latest)
has these files:

| File | For |
|---|---|
| `Morax-Setup-x86_64.run` | Linux: the install wizard with the app inside (no download needed) |
| `morax_<version>_amd64.deb` | Debian, Ubuntu, Linux Mint, Pop!_OS |
| `Morax-x86_64.AppImage` | other Linux distributions |
| `Morax-Setup.exe` | Windows 10 and 11 (64-bit) |
| `SHA256SUMS` | checksums of all of the above |

All builds are 64-bit (x86_64). Morax keeps your settings, saved signatures and recent files in
`~/.config/Morax` on Linux and `%APPDATA%\Morax` on Windows. Uninstalling leaves that folder alone.

### Coming from Inkwell PDF

Morax was called Inkwell PDF up to version 1.4.0. Installing Morax over it, by any of the ways below or by Inkwell's
own Check for Updates, replaces it:

- On its first start Morax moves the settings, signatures, stamps, recent files and downloaded translation models
  from `~/.config/Inkwell PDF` (Windows: `%APPDATA%\Inkwell PDF`) to its own folder, and says so once. Morax 1.5.0
  missed this; from 1.5.1 on, Morax offers to bring them over if it finds both folders. It then restarts, and keeps
  what Morax had saved in "Morax (before Inkwell settings)" next to its folder.
- Linux: the `morax` package replaces the `inkwell-pdf` package. Where Inkwell was the default PDF app, Morax becomes
  it, and the menu entry, icons and previews an Inkwell "just for me" install left in `~/.local` are removed. The
  install wizard replaces an Inkwell install of any kind and keeps its default-app and desktop-shortcut choices.
- Windows: the installer updates the Inkwell install, moves it to a `Morax` folder beside the old one and removes
  the old folder, Start menu entry and Default apps entry.
- After Inkwell 1.4.0 updates itself to Morax, open Morax from your menu if it does not open again by itself.
  Releases carry copies of the installers under Inkwell's file names for that version's updater.

## Linux

### The install wizard (recommended)

```sh
sh Morax-Setup-x86_64.run
```

On a desktop with Python's GTK bindings (`python3-gi` and GTK's introspection files, which most desktops have) the
wizard is a setup window: Welcome, License, Options, Installing (with a progress bar and a short log) and Finished, where
**Open Morax now** starts the app. The Options page asks who the install is for (just you, or everyone on
the computer), whether Morax becomes your default PDF app, and whether to put a shortcut on your desktop. It only
offers what works on your system, and explains what doesn't. Steps that need administrator rights still go
through your system's own password dialog (`pkexec`); the window never sees your password.

Without the GTK bindings, or with `--no-gui`, the wizard uses dialog windows when your desktop has `zenity`, a text
interface (`whiptail`) in a terminal, or plain questions otherwise. It asks how to install:

- **As a system package (.deb)**, on Debian, Ubuntu, Mint and Pop!_OS. apt installs it into `/opt/Morax`,
  sets up Chromium's sandbox helper, and on Ubuntu 24.04 and later adds an AppArmor profile so the app can use
  its sandbox. Needs your password.
- **Just for me**: the AppImage, in `~/.local/opt/morax`, with a menu entry and icons. No password. Not
  available on Ubuntu 24.04 and later (see below).
- **For everyone**: the AppImage in `/opt/morax`. Needs your password.

At the end it offers to make Morax your default PDF app and to open it.

From a copy of this repository you can run the same wizard: `bash installer/linux/install.sh`. It uses a build in
`./dist` if there is one, and otherwise downloads the latest release and checks it against `SHA256SUMS` (it
refuses to install a file whose checksum doesn't match). The `.run` file checks the files packed inside it the
same way.

| Option | What it does |
|---|---|
| `--yes` | no questions: the .deb on Debian-like systems, the AppImage just for you elsewhere |
| `--system` | install for everyone |
| `--appimage` | use the AppImage even where the .deb would be used |
| `--from-source` | build first (`npm ci && npm run dist:linux`; needs Node.js 22) |
| `--default-viewer` / `--no-default-viewer` | answer the default-PDF-app question in advance |
| `--desktop-shortcut` | also put a shortcut on your desktop (the setup window asks; removed again by `--uninstall`) |
| `--no-gui` | use the dialog-box, `whiptail` or terminal wizard instead of the setup window |
| `--skip-apparmor` | on Ubuntu 24.04+, install the AppImage without an AppArmor profile (you then allow the app yourself) |
| `--dry-run` | print every step it would take, change nothing |
| `--uninstall` | remove everything the installer added, and put back your previous default PDF app |

**Ubuntu 24.04 and later.** These releases only let a program use unprivileged user namespaces when an AppArmor
profile allows it, and Morax's security sandbox (Chromium's) needs them. The .deb brings its own profile. For an
AppImage installed for everyone, the wizard explains this and offers to add a profile that covers only Morax's
program file (`/etc/apparmor.d/morax-appimage`). It doesn't add one for an install in your home folder,
because anything running as you could replace that program file; there it asks you to choose the .deb or an
install for everyone instead. It never turns the sandbox off.

**Previews of PDFs.** File managers that use freedesktop thumbnailers (GNOME Files and the GNOME desktop, Nemo,
Caja, Thunar) can show each PDF with a picture of its first page. The `.deb` installs a thumbnailer for this in
`/usr/share/thumbnailers`; the wizard puts the same one in `~/.local/share/thumbnailers` for an install just for
you, or `/usr/local/share/thumbnailers` for everyone. It runs `pdftoppm` from `poppler-utils`: the `.deb` recommends
that package, so apt installs it; elsewhere install it yourself if you have no previews (the thumbnailer is
skipped while `pdftoppm` is missing). If another PDF thumbnailer is installed, such as Papers' or Evince's, your
file manager may use that one instead; the pictures look much the same. Uninstalling removes the thumbnailer.

**No libfuse2?** AppImages normally mount themselves with FUSE 2. Where `libfuse2` is missing, the wizard unpacks
the AppImage instead, so you don't need to install anything.

### Installing a package yourself

```sh
sudo apt install ./morax_<version>_amd64.deb     # Debian, Ubuntu, Mint, Pop!_OS
sudo apt remove morax                            # to uninstall
```

Use `apt install ./file.deb` rather than `dpkg -i`: apt pulls in the dependencies.

You can also run the AppImage directly (`chmod +x Morax-x86_64.AppImage`, then start it). It needs
`libfuse2` (`libfuse2t64` on Ubuntu 24.04 and later), and on Ubuntu 24.04 and later it needs an AppArmor profile
for its sandbox, which a directly started AppImage doesn't have. The wizard handles both.

To make Morax the default PDF app later: `xdg-mime default morax.desktop application/pdf`.

## Windows

Run `Morax-Setup.exe`. The setup wizard welcomes you, shows the license, asks whether to install just for you
or for everyone on the computer (everyone needs administrator approval), and where. It adds Start-menu and desktop
shortcuts and registers Morax as an app that opens PDF files.

**Previews of PDFs.** File Explorer shows no picture of a PDF's first page unless an app provides one. Morax's
installer adds a small thumbnail handler (`resources\morax-thumbnails.dll`) that draws the first page with
Windows' own PDF renderer. It is registered for Morax's file type only, so you see the previews once Morax is
your default PDF app, and other PDF apps' previews are left alone. Explorer keeps thumbnails in a cache, so files
it has already shown may keep their old icon for a while. Uninstalling removes the handler.

Windows doesn't let an installer make itself the default PDF app. On the last page, tick **Make Morax my
default PDF app** to open Settings > Default apps, then choose Morax for `.pdf`.

The installer isn't code-signed yet, so SmartScreen may say "Windows protected your PC". Choose **More info**,
then **Run anyway**. Uninstall from Settings > Apps > Installed apps.

### The PowerShell installer

`installer/windows/install.ps1` downloads the latest `Morax-Setup.exe` and `SHA256SUMS`, refuses to go on
if the checksum doesn't match, and then starts the installer:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1            # the installer's wizard
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Silent    # no wizard, just for you
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Silent -AllUsers
```

About the execution policy: Windows doesn't run unsigned PowerShell scripts by default. `-ExecutionPolicy Bypass`
on the command line applies to that one run only and doesn't change your settings. If you downloaded the script
with a browser, `Unblock-File .\install.ps1` removes the downloaded-from-the-internet mark first. To run it
straight from GitHub without saving it (read it first):

```powershell
irm https://raw.githubusercontent.com/NexusSin/inkwell-pdf-reader-and-editor/main/installer/windows/install.ps1 | iex
```

## Checking a download yourself

`SHA256SUMS` protects against damaged or incomplete downloads. It is published next to the files it describes,
though, so it is not a signature: it can't prove who made a release. The Windows installer isn't code-signed yet
either.

```sh
sha256sum --ignore-missing -c SHA256SUMS        # Linux, in the folder with the downloads
```

```powershell
(Get-FileHash .\Morax-Setup.exe -Algorithm SHA256).Hash   # compare with the line in SHA256SUMS
```

## Building the packages

```sh
npm ci                  # also fills src/vendor: pdf.js, pdf-lib, fonts, text recognition, the spelling checker and
                        # the translation engine (its language models are downloaded by the app when first needed)
npm run dist:linux      # dist/: the AppImage, the .deb and Morax-Setup-x86_64.run
npm run dist:win        # dist/Morax-Setup.exe (on Windows; on Linux electron-builder needs Wine)
npm run dist            # the packages for the system you're on
npm run smoke           # starts the app hidden and checks the protocol, CSP, text recognition, translation
                        # and bridge
```

On Windows, build the File Explorer thumbnail handler before `npm run dist:win`, with Visual Studio's C++ tools and
the Windows SDK (which has the C++/WinRT headers) and CMake:

```powershell
cmake -S native/windows-thumbnails -B native/windows-thumbnails/out -A x64
cmake --build native/windows-thumbnails/out --config Release
```

electron-builder then puts `native/windows-thumbnails/out/bin/morax-thumbnails.dll` in the app's resources. A
build without it works, but has no previews. The release workflow always builds it and stops if it fails.

Where AppArmor blocks the sandbox of the development copy of Electron (Ubuntu 24.04 and later, started from a
normal terminal), run the smoke test as `npm run smoke -- --no-sandbox`. Packaging settings are in
`electron-builder.yml`; the icons and the installer pictures (the Windows installer's side and header bitmaps, the
Linux setup window's side panel) are made from `build/icon.svg` with `node build/make-icons.mjs` (needs Google
Chrome), and the results are committed. Tagging a commit `v<version>` builds and publishes a release
(`.github/workflows/release.yml`).
