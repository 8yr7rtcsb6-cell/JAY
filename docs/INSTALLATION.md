# Installation

JAY Mark I, version 0.7.0, public beta.

## Which file do I need?

The newest version is always on [JAY's download page](https://github.com/8yr7rtcsb6-cell/jay/releases/latest). It has the files for Windows, Mac and Linux. If a Linux file is missing there, it can be [built from the source](https://github.com/8yr7rtcsb6-cell/jay).

| Your computer | File |
|---|---|
| Windows 10 or 11, 64-bit | `JAY-Mark-I-0.7.0-win-x64.exe` |
| Mac with an Apple chip (M1 or newer), macOS 13 or newer | `JAY-Mark-I-0.7.0-mac-arm64.zip` |
| Mac with an Intel chip, macOS 13 or newer | `JAY-Mark-I-0.7.0-mac-x64.zip` |
| Ubuntu, Debian, Linux Mint | `JAY-Mark-I-0.7.0-linux-amd64.deb` |
| Fedora, openSUSE | `JAY-Mark-I-0.7.0-linux-x86_64.rpm` |
| Another 64-bit Linux | `JAY-Mark-I-0.7.0-linux-x64.tar.gz` |
| Linux on a 64-bit ARM computer | the files with `arm64` or `aarch64` in their names |

**These files are not signed.** Signing needs paid certificates that this beta doesn't have. Windows and macOS will warn you that they don't know who made JAY, and they are right to. Only continue if you trust where you got the file, and compare its checksum first.

**Only the Linux version for Intel and AMD has been tried properly,** as `.deb` and `.tar.gz` on Ubuntu 24.04. One person has used versions 0.2.0 and 0.2.1 on a Mac. The Windows, ARM Linux and `.rpm` files were built, but nobody has run them yet. See [What is tested](TESTING.md).

## What JAY needs

- About 400 MB of disk space for JAY itself, and 2 to 6 GB more for each AI model
- 8 GB of memory for small AI models, 16 GB or more for comfortable use
- A graphics card with current drivers. Without one JAY works, but 3D is slow
- For pictures and videos: 5 to 15 GB of disk space, 16 GB of memory, and a graphics card with 8 GB or more if you don't want to wait long. macOS 26, Windows on Intel or AMD, or Ubuntu 24.04 on them
- For AI chat on your own computer: [Ollama](https://ollama.com/download), which is free
- Optional: a webcam, a microphone, [Blender](https://www.blender.org/download/) and [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer/releases)

## Check the file first

`SHA256SUMS.txt` lists the checksum of every file. Work out the one of your file and compare. They have to be exactly the same.

Windows, in PowerShell:

```powershell
Get-FileHash .\JAY-Mark-I-0.7.0-win-x64.exe
```

macOS, in Terminal:

```bash
shasum -a 256 JAY-Mark-I-0.7.0-mac-arm64.zip
```

Linux:

```bash
sha256sum --check --ignore-missing SHA256SUMS.txt
```

## Windows

1. Open the `.exe` file
2. Windows may say **Windows protected your PC**. If the checksum was right, choose **More info**, then **Run anyway**
3. Accept the licence, choose a folder and finish. JAY is installed for your Windows user only, and needs no administrator rights
4. Start JAY from the Start menu

## macOS

1. Open the `.zip` file, and drag **JAY** into **Applications**
2. Open JAY. macOS says that it can't check it. Close that message
3. Open **System Settings → Privacy & Security**, scroll down and choose **Open Anyway** beside JAY
4. The first time you use the camera, the microphone, a shared screen or a machine on your network, macOS asks whether JAY may

## Linux

**Ubuntu, Debian and Linux Mint.** In the folder with the file:

```bash
sudo apt install ./JAY-Mark-I-0.7.0-linux-amd64.deb
```

**Fedora:**

```bash
sudo dnf install ./JAY-Mark-I-0.7.0-linux-x86_64.rpm
```

Then start JAY from the menu, or with `jay`.

**The `.tar.gz` file** needs no installation: unpack it and start `jay` in the folder. Current versions of Ubuntu only let installed programs build the sandbox JAY needs, so use the `.deb` there. Never start JAY with `--no-sandbox`: that switches off a protection between JAY and your computer.

There is no AppImage. That format starts programs without their sandbox on some systems, and doesn't say so.

**API keys on Linux** are kept safest with a keyring, such as GNOME Keyring or KWallet. Most desktops have one. Without it, JAY still encrypts them with your account's key.

## Give JAY a brain

1. Install [Ollama](https://ollama.com/download) and start it
2. In JAY, say hello and press **Download** for the recommended model, `qwen3:4b`, about 2.5 GB

## Update

From version 0.5.0 on, JAY gets new versions by itself. When one is ready, a line at the top says so, and **Restart and update** puts it to use. Under **Settings → About and help** you can look right away, read what is new, or switch this off.

- Only what changed is fetched, and only files signed with JAY's own key are used
- The program you installed stays as it is. New versions lie in JAY's data folder, so they need no administrator rights, also on Linux
- If a new version doesn't start twice in a row, JAY goes back to the one before
- Now and then a version needs the installer, because it brings a newer Electron. JAY then says so and shows you where it is

**From an older version, or by hand:** install the newer one over the old one. Your work stays. Save a full backup first under **Memory → Backups**.

## Remove JAY

- **Windows:** Settings → Apps → JAY → Uninstall
- **macOS:** drag JAY from Applications to the Bin
- **Ubuntu, Debian:** `sudo apt remove jay`
- **Fedora:** `sudo dnf remove jay`

**Your work stays on the computer** after that. To delete it too, use **Settings → Your account** before you remove JAY, or delete this folder afterwards:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\JAY` |
| macOS | `~/Library/Application Support/JAY` |
| Linux | `~/.config/JAY` |

If you used the cloud copy, empty it first under **Settings → Cloud copy**.

## Run it from source

You need [Node.js](https://nodejs.org) 22.13 or newer. In JAY's folder:

```bash
npm install
```

```bash
npm start
```

On Linux, JAY from source keeps its work in `~/.config/jay`, with small letters, so it doesn't share it with an installed JAY. To move your work over, save a full backup in one and open it in the other.
