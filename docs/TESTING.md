# What is tested, and what isn't

JAY Mark I, version 0.2.2, public beta. Everything here was checked by automatic tests and by scripts that used the real program, on **one Linux computer without a graphics card, camera, microphone or loudspeaker**: Ubuntu 24.04 in a container. No person outside of the project has tested JAY yet, and nobody has checked its security independently.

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
- **Most of the macOS version.** One person has started versions 0.2.0 and 0.2.1 on a Mac, signed in and connected a Gemini key. Asking Gemini something failed there, and version 0.2.2 has a possible cure that nobody has tried on a Mac yet. Nothing else was tried there
- **The `.rpm` package,** and any Linux other than Ubuntu 24.04
- **A normal Ubuntu desktop.** It limits sandboxes more than the test container did. The `.deb` brings a rule for that, which was installed but never put to the test
- **A real camera, microphone, loudspeaker or graphics card.** The camera and hand tracking were tried with recorded pictures, speech with recorded and computer-made voices
- **Paid AI services with a real key.** Claude, ChatGPT, Gemini, Grok, DeepSeek, Mistral, Groq and OpenRouter were tried against stand-ins that answer as their documentation says
- **Signing in from a second physical computer.** The server is online and was used over the internet, but always from the one test computer, with separate installations and browsers in the place of other computers
- **The web page at its final address.** It ran on the test computer, against the real server and in Cloudflare's own program for trying pages. Nobody has put it online yet
- **Emails** to confirm an address or for a forgotten password, and **signing in with Google or Apple,** against the real project. A stand-in took their place
- **Becoming the owner** in the real project. It was tried with the same database rules on the test computer. A temporary administrator was used in the real project, and deleted
- **Browsers other than Chromium** for the web page
- **Reminders, screen sharing and the system's credential store on Windows and macOS**
- **3D models above about 500,000 triangles in the workspace.** They open, but the test computer couldn't draw them smoothly
- **Payments.** There are none. This release is free

## Tried with the real thing

- Accounts, encryption, recovery, the security log, and searches for readable text and keys on the disk
- **Online accounts on the real server, over HTTPS:** creating one, signing in on two installations at once, signing one out, the recovery code, the wait after five wrong passwords, giving and taking Professional, ordinary users being refused everything an administrator may do, and a small cloud copy. From JAY itself and from the web page. The accounts used for it are deleted
- Chat with small local models through Ollama, during development. For this release, a stand-in took Ollama's place
- Modes, limits, the council, cancelling, and connections that fail halfway
- Everything without internet, and local-only mode: no connection left the computer
- Speech recognition with Whisper, voices with Piper, and “Hey JAY”, with recorded and computer-made speech
- Hand tracking on photos and renderings. Without a graphics card it managed 8 pictures a second
- Camera controls and the permission for every picture, with an artificial camera
- FreeCAD 26.3, Blender 4.0 and OrcaSlicer on Linux
- Skills in their sandbox, with packages from the real npm
- Recovery after JAY is killed, its window crashes, its database is damaged, or it fails to start
- On Ubuntu 24.04: installing the `.deb`, starting it with its sandbox, and removing it, which left the work in place. The `.tar.gz` too

## Not there yet

Automatic updates, signed installers, an AppImage, designing CAD by voice, threads and lasting constraints in CAD, tool changes for mills, slicing for resin printers, Bambu Lab and GRBL machines, scanned PDFs, deleting an online account from inside JAY (the web page can), two-factor sign-in, and languages other than English for the interface.
