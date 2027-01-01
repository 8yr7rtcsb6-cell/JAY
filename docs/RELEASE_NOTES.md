# JAY Mark I — Version 0.7.0

Public beta, January 2027. There are four plans. Community is free. Maker, Professional and Enterprise cost money.

> **This is a test version.** Nobody outside of the project has used it yet, and nobody has checked its security independently. Keep copies of work that matters. Don't rely on it for anything where a mistake could hurt someone.

## What it does

- **Talks with you** through AI models on your own computer, or paid services with your own API keys and firm spending limits. Eco, Smart and Council modes decide who answers
- **Listens and speaks** with Whisper and Piper, on your computer, also on “Hey JAY”
- **Sees** what you show it, and follows your hands to move 3D objects
- **Builds in 3D:** shapes, imported models, physics for learning, exact parts with JAY’s own CAD, and meshes with Blender. In your own words, too
- **Makes pictures and short videos** from your words, on your computer
- **Prepares and watches machines** in Forge, simulated or real. Only a person can start a real one
- **Helps on your computer** within the folders and applications you approve
- **Writes new skills** for itself, in a sandbox, and installs them only when you agree
- **Remembers** what you allow, encrypted, with versions, backups and a bin

The [user manual](USER_MANUAL.md) has the details.

## What to know before you start

- **No physical machine has ever been connected to it.** Four of the five kinds of real machines were only tried against stand-ins. The machines without an address are simulated
- **The Windows and ARM Linux versions have never been started, and the Mac version hardly.** One person has used versions 0.2.0 to 0.2.2 on a Mac. All were built on Linux, where only the version for Intel and AMD was tried properly
- **The installers aren't signed.** Windows and macOS will warn you. [Installation](INSTALLATION.md) says what to do
- **Paid AI services, Google and Apple sign-in and account emails** were only tried against stand-ins
- **Nobody has signed in from a second physical computer yet.** The server is online and works over the internet, but it was only used from one computer
- **Updating itself was tried on Linux, and once on a Mac, but never on Windows.** Versions before 0.5.0 can't do it, so this one has to be installed by hand once more

The full list is in [What is tested, and what isn't](TESTING.md).

## New in 0.7.0

- **Imagine: pictures and videos from your words,** from JAY Maker up. Your own computer makes them with free models, so nothing leaves it and nothing costs extra. Each plan makes larger pictures and longer, sharper videos: up to 5 seconds with Maker, 15 with Professional and 30 with Enterprise
- **Say it in the chat:** “Make a picture of a red robot in Paris”. Turn a picture into a video with **Make it move**
- **It wants a strong computer.** Without a graphics card a small picture took seven to nine minutes on our test computer and each second of a quick video two to three. It was never tried with a graphics card. The Mac and Windows versions of this part have never been run
- **A tidier small window:** Skills, Memory and Connections are under **More** there

## New in 0.6.1

- **Just say it:** “Turn on my camera”, “Turn off the camera”, or both in one sentence: “Activate my camera and spawn in a metal sphere”. JAY does it itself, without an AI model. The switch under Privacy still has the last word
- **New shapes from anywhere.** “Create a red cube” also works outside of Studio, and opens it. “Spawn” and “summon” count too
- **3D views try again** when the graphics card refuses a picture for a moment. If it goes on refusing, only the picture is missing, and the rest of Physics, Studio or the Dashboard can still be used
- **When a part of JAY stops, it says what went wrong.** Physics stopped on one person’s Mac. A refused picture leads to exactly that message and is solved. Physics works on that Mac again in 0.7.0, so it was probably the cause

## New in 0.6.0

- **Teams.** One Enterprise plan is for five people now: you, and up to four others you invite with a code. You see who is in your team and can remove anyone. It is under **Settings → Online account and plans**, and on JAY's web page

## New in 0.5.1

- **Maker, Professional and Enterprise cost money now.** Enterprise can be bought like the others, for £19.99 a month or £199.99 a year. Community stays free
- **Free picks have ended.** Whoever picked a plan for free has Community again, except people JAY's administrator gave one. Nobody is charged without subscribing, and everything you made still opens

## New in 0.5.0

- **JAY updates itself.** It looks for a new version twice a day and fetches only what changed, usually a few MB instead of 160. You press **Restart and update** when it suits you. If a new version doesn't start, JAY goes back to the one before by itself
- **Four plans:** Community, Maker, Professional and Enterprise. JAY's administrator can give any of them to anyone
- **Payments through Stripe,** for when JAY's owner starts them. In 0.5.0 a plan still cost nothing until then
- **Plans above Community belong to an online account now,** which is free to make. If you used JAY without one, sign in or make one and pick your plan again. Everything you made stays, and opens on every plan

## New in 0.4.0

This version is about CAD. **JAY has a CAD engine of its own now**, written from scratch. There is nothing else to install.

- **Draw with the mouse:** lines, rectangles and circles that snap to a grid, with every length shown while you draw. Corners can be moved, added and removed
- **New features:** hollow out, mirror, and repeat in a row or around an axis
- **Save for 3D printing** as 3MF or STL, next to STEP for other CAD programs
- **Quick:** the engine starts when you open a design, does each step only once, and rests again after five minutes. Starting JAY takes no longer, and no more memory
- **FreeCAD isn't used any more.** Your designs and the STEP files in them stay as they are: JAY kept the originals, and reads them again with its own engine

The engine is young. It was compared with FreeCAD on many parts and files, but some parts it can't make yet: it then says so and changes nothing. It reads most STEP files, not all. Check sizes that matter before you make something.

## New in 0.3.0

This version is about speed, on every kind of computer. The times are from one Linux computer without a graphics card, with 0.2.2 and 0.3.0 measured the same way. Other computers will show other numbers.

- **The sign-in page is there in 0.4 seconds** instead of 0.6. It loads a twentieth of what it used to, and the rest arrives while you type
- **Signing in takes 0.4 seconds** instead of 0.65. Your password is as hard to guess as before: JAY only stopped doing the same calculation twice
- **Dashboard, Vision and Studio switch at once.** The first visit to Studio took 1.3 seconds, because JAY rebuilt the whole 3D workspace each time
- **Less memory:** about 80 MB less after signing in
- **Less work while idle:** JAY's core is drawn more cheaply, and rests more when you're away or in another window
- **3D quality picks itself.** The new choice **Automatic** looks at the graphics card, processor and memory. It is the usual one for new accounts. If you have used JAY before, choose it under **Settings → 3D quality**
- **Hand tracking looks at about 14 pictures a second** instead of 10, because it no longer waits for the camera after each one. **Use the graphics card** in the hand settings can make it faster still. It is off at first, and nobody has tried it on a real graphics card yet
- JAY no longer asks Google for a spelling dictionary, which 0.2.2 did when it prepared the connection for AI services

## New in 0.2.2

- **Paid AI services are called the way a browser calls them.** JAY now follows your system's proxy and certificates. Some networks cut the old connections off with `ECONNRESET`. No cookies are kept, and services see only “JAY” and its version

## New in 0.2.1

- **Patient on slow internet.** JAY waited only a quarter of a second for each address of a service. It now waits ten times as long, tries again when there was no connection, and names the kind of fault
- **Free models work with a spending limit of $0**
- **Memory use on a Mac** no longer counts files that macOS can drop at any time

## New in 0.2.0

- **One account for all your computers.** Create it when JAY starts, and sign in with it anywhere. Your work stays where it is, unless you switch on the cloud copy
- **A new first page,** with “Remember me”, a password you can show, and help for a forgotten one
- **A web page** for your account and for JAY's administration, in any browser
- **JAY's own server** for accounts, with Argon2id, limits against guessing, and sign-ins you can end from elsewhere
- **For administrators:** security activity, system status, signing someone out everywhere and deleting an account

**If you come from 0.1.0:** your work and your account on this computer stay as they are. Online sign-in and the cloud copy of 0.1.0 no longer work, because the server is new. Create an online account again under **Settings → Online account and plans**.

## Fixed and improved in 0.1.0

**Safety**

- Stop and Pause for a real machine are sent at once. Before, a machine that answered slowly could delay them by several seconds. If one fails, JAY now says to use the stop on the machine
- The installed program is locked down further: it can't be turned into a bare Node, takes no debugging or Node options, and only runs its own, checked code

**Reliability**

- A reply that breaks off halfway is now shown as incomplete, for Ollama and for all eight paid services. Before, half an answer could look like a whole one
- A download of an AI model that breaks off is no longer reported as finished
- JAY makes a backup every hour while you work, instead of once a day
- A model that takes too long to start gets a message of its own, instead of “can't reach Ollama”
- 3D models you no longer look at are closed, so memory doesn't keep growing

**Speed**

- JAY uses about half as much of the processor when idle, and about a sixth with less motion switched on
- Large 3D models no longer freeze the window while JAY prepares them for hand control
- The animated core fades in at the start, and slows down when you work in another window

**New**

- Installers for Windows, macOS and Linux
- **Settings → About and help** has this page, the manual and all other documents, without the internet

## Known problems

- On a computer without a graphics card, 3D is slow, and models above 500,000 triangles are hard to work with
- “Hey JAY” misses some calls and sometimes reacts to similar names
- Small AI models make mistakes when they build larger things or write skills
- Commands for building and for your computer work in English only
- An installed JAY can't repair its own code with ULTRON, because it has no source. It still recovers from crashes

## Licence

JAY's own code is MIT. The installers contain eSpeak NG, so as a whole they are under the GPL, version 3. See [Licences](THIRD_PARTY.md).
