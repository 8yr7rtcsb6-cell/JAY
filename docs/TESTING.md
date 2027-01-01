# What is tested, and what isn't

JAY Mark I, version 0.7.0, public beta. Everything here was checked by automatic tests and by scripts that used the real program, on **one Linux computer without a graphics card, camera, microphone or loudspeaker**: Ubuntu 24.04 in a container. No person outside of the project has tested JAY yet, and nobody has checked its security independently.

## Simulated, not real

- **The simulated 3D printer, mill, laser cutter and robotic arm in Forge** run inside JAY. They are marked as simulated everywhere. Nothing they show proves that a real machine would do the same
- **The Physics section is for learning.** It moves rigid objects. It isn't an engineering analysis and says nothing about strength or safety

## Connections to machines

**JAY has never been connected to a physical machine.** Watch closely, begin with something small, and keep the machine's own emergency stop within reach.

| Machine | Tried with |
|---|---|
| OctoPrint | A real OctoPrint 2.0 with its virtual printer, during development. Not repeated for this release |
| Prusa printers through PrusaLink | A stand-in built from its published interface |
| Klipper printers through Moonraker | A stand-in built from its published interface |
| Duet boards (RepRapFirmware 3) | A stand-in built from its published interface |
| Universal Robots e-Series | A stand-in built from its published interface |
| Cameras of machines | A stand-in |

## Never tried

- **The Windows and ARM Linux versions.** They were built on Linux and only their files were checked. Nobody has installed or started them
- **Most of the macOS version.** One person has used versions 0.2.0 to 0.2.2 on a Mac: signed in, chatted with a free Gemini model on 0.2.2, and had their hands followed through a real camera. Nothing else was tried there, and versions 0.3.0 to 0.5.1 not at all. A later one was opened on a Mac too, where Physics stopped. In 0.7.0 it opens there
- **How fast it is on a Mac, on Windows or with a graphics card.** All times in the release notes are from the one test computer. Following hands with the graphics card worked there only with a slow imitation of one
- **Making pictures and videos on a Mac, on Windows or with a graphics card.** Only the Linux version ran, on the processor alone. Of the finest videos, the sizes above 768 × 448 for pictures and above 640 × 352 for videos, and videos longer than two seconds, none was made for real: they take hours without a graphics card
- **The `.rpm` package,** and any Linux other than Ubuntu 24.04
- **A normal Ubuntu desktop.** It limits sandboxes more than the test container did. The `.deb` brings a rule for that, which was installed but never put to the test
- **A real microphone, loudspeaker or graphics card,** and a real camera outside of that one Mac. The camera and hand tracking were tried with recorded pictures, speech with recorded and computer-made voices
- **Paid AI services with a real key.** Claude, ChatGPT, Gemini, Grok, DeepSeek, Mistral, Groq and OpenRouter were tried against stand-ins that answer as their documentation says
- **Signing in from a second physical computer.** The server is online and was used over the internet, but always from the one test computer, with separate installations and browsers in the place of other computers
- **The web page at its final address.** It ran on the test computer, against the real server and in Cloudflare's own program for trying pages. Nobody has put it online yet
- **Emails** to confirm an address or for a forgotten password, and **signing in with Google or Apple,** against the real project. A stand-in took their place
- **Becoming the owner** in the real project. It was tried with the same database rules on the test computer. A temporary administrator was used in the real project, and deleted
- **Updating itself on Windows.** On a Mac one person updated to 0.7.0 from inside JAY, and it worked
- **Browsers other than Chromium** for the web page
- **Reminders, screen sharing and the system's credential store on Windows and macOS**
- **3D models above about 500,000 triangles in the workspace.** They open, but the test computer couldn't draw them smoothly
- **Payments with real money, or with Stripe itself.** The whole way was tried with a stand-in: subscribing, renewing, changing, a failed payment, cancelling, forged messages. Every request JAY makes was also checked by Stripe's own test server against the rules of its interface

## Tried with the real thing

- Accounts, encryption, recovery, the security log, and searches for readable text and keys on the disk
- **Online accounts on the real server, over HTTPS:** creating one, signing in on two installations at once, signing one out, the recovery code, the wait after five wrong passwords, giving and taking Professional, ordinary users being refused everything an administrator may do, and a small cloud copy. From JAY itself and from the web page. The accounts used for it are deleted
- Chat with small local models through Ollama, during development. For this release, a stand-in took Ollama's place
- Modes, limits, the council, cancelling, and connections that fail halfway
- Everything without internet, and local-only mode: no connection left the computer
- Speech recognition with Whisper, voices with Piper, and “Hey JAY”, with recorded and computer-made speech
- Hand tracking on photos and renderings. Without a graphics card it managed about 14 pictures a second
- Turning the camera on and off in words, alone and together with a new shape, and the refusal when it is switched off under Privacy
- 3D views when the graphics card refuses a picture, for a moment and for longer. The refusal was made by hand, because this computer has no graphics card
- Camera controls and the permission for every picture, with an artificial camera
- JAY's own CAD engine: volumes worked out by hand, 23 parts and 36 STEP files compared with FreeCAD, and STEP, 3MF and STL files from JAY opened there. It has not seen files from SolidWorks, Fusion, Onshape or other programs yet
- Blender 4.0 and OrcaSlicer on Linux
- **Making a picture and a short video from JAY,** on Linux without a graphics card, with the real models: the download of the program, the picture by a wish in the chat, a video that starts with it, two parts joined into one, and playing it. The models themselves were put in place by hand, after the same files had been downloaded and measured
- Skills in their sandbox, with packages from the real npm
- Recovery after JAY is killed, its window crashes, its database is damaged, or it fails to start
- On Ubuntu 24.04: installing the `.deb`, starting it with its sandbox, and removing it, which left the work in place. The `.tar.gz` too
- Updating itself, with two installed versions on Linux: fetching what changed, restarting with it, a changed file, a version that crashes, and going back
- **Building and publishing a version on GitHub with one click.** 0.6.1 was made that way, every file was downloaded again and checked, and a 0.6.0 from the release page updated itself to it on Linux
- **Updating itself from the real release page on GitHub,** on Linux, from 0.5.1 to 0.6.0. That 0.5.1 was built anew from its source
- **Teams on the real server:** making one, inviting, joining, refusing, removing. The accounts used for it are deleted

## Not there yet

Signed installers, an AppImage, designing CAD by voice, threads and lasting constraints in CAD, tool changes for mills, slicing for resin printers, Bambu Lab and GRBL machines, scanned PDFs, deleting an online account from inside JAY (the web page can), two-factor sign-in, and languages other than English for the interface.
