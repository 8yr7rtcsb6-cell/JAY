# What is tested, and what isn't

JAY Mark I, version 0.1.0, public beta. Everything here was checked by automatic tests and by scripts that used the real program, on **one Linux computer without a graphics card, camera, microphone or loudspeaker**: Ubuntu 24.04 in a container. No person outside of the project has tested JAY yet, and nobody has checked its security independently.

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

- **The Windows, macOS and ARM versions.** They were built on Linux and only their files were checked. Nobody has installed or started them
- **The `.rpm` package,** and any Linux other than Ubuntu 24.04
- **A normal Ubuntu desktop.** It limits sandboxes more than the test container did. The `.deb` brings a rule for that, which was installed but never put to the test
- **A real camera, microphone, loudspeaker or graphics card.** The camera and hand tracking were tried with recorded pictures, speech with recorded and computer-made voices
- **Paid AI services with a real key.** Claude, ChatGPT, Gemini, Grok, DeepSeek, Mistral, Groq and OpenRouter were tried against stand-ins that answer as their documentation says
- **Signing in with Google or Apple, and emails** for new accounts and forgotten passwords, against the real project
- **The cloud copy and the administration with a real account.** The database rules were tested in a real Postgres, and are in place in the real project
- **Reminders, screen sharing and the system's credential store on Windows and macOS**
- **3D models above about 500,000 triangles in the workspace.** They open, but the test computer couldn't draw them smoothly
- **Payments.** There are none. This release is free

## Tried with the real thing

- Accounts, encryption, recovery, the security log, and searches for readable text and keys on the disk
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

Automatic updates, signed installers, an AppImage, designing CAD by voice, threads and lasting constraints in CAD, tool changes for mills, slicing for resin printers, Bambu Lab and GRBL machines, scanned PDFs, deleting an online account from inside JAY, and languages other than English for the interface.
