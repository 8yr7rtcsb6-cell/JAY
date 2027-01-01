# User manual

JAY Mark I, version 0.7.0, public beta.

JAY is a desktop AI assistant that runs on your own computer. It is free, open source, and works offline. To install it, see [Installation](INSTALLATION.md). If something goes wrong, see [Troubleshooting](TROUBLESHOOTING.md). What has been tried and what hasn't is in [What is tested](TESTING.md).

## First steps

1. **Create your account,** or sign in if you have one from another computer. It can be for all your computers, or only for this one. Pick a long password, because it encrypts your work
2. **Save the recovery code** somewhere safe, such as a password manager. It is the way back if you forget the password
3. **Go through the setup.** It asks for your name and theme, an online account if you want one, privacy, a local AI model, voice and camera. You can skip any of it and run it again from Settings
4. **Say hello** in the message box. Without an AI model, `/help`, `/time`, `/system` and building with words already work

## Find your way

The left half follows the navigation. The right half is always JAY. Drag the bar between them to resize, double-click it to reset.

| Section | What it does |
|---|---|
| Dashboard | Live camera with the transparent 3D workspace on top |
| Vision | Camera with mirror, resolution, full screen, photos and hand tracking. **Show JAY** adds a picture to your next message |
| Studio | 3D modelling with hierarchy, materials and light |
| Physics | Sandbox for gravity, collisions and mechanisms, with a timeline. For learning only |
| Imagine | Pictures and short videos from your words, made on your own computer. From JAY Maker up |
| Council | Specialists answer, critique each other and agree on one answer |
| Forge | 3D printers, CNC mills, laser cutters and robotic arms, simulated or real: prepare files, look at them, watch the machine. Export as GLB, glTF, STL, OBJ or PLY |
| Projects | Your 3D scenes and CAD designs with pictures, folders and older versions |
| CAD | Exact parts, assemblies and drawings in millimetres, and STEP files |
| Assets | Your own 3D models: import, sort, preview and convert |
| Computer | What JAY may do on this computer, what you approved, reminders and the activity log |
| Memory | What JAY knows about you, search, export, backups and the bin |
| Connections | API keys, cloud models, spending limits and usage |
| Settings | AI services, limits, personality, voice, camera, gestures, themes, 3D quality, machines, shortcuts, memory, cloud copy, privacy, your account, online account and plans |
| Security | For the administrator, behind the shield: activity, alerts, accounts and checks |
| Administration | For the owner of JAY and their administrators: online accounts, plans, settings for everyone, security, system status |

These are the usual keys. You can change them in Settings.

- **Ctrl+1** to **Ctrl+9**, then **Ctrl+0**, switch sections. **Ctrl+E** opens CAD, **Ctrl+K** opens Computer, **Ctrl+P** opens Physics, **Ctrl+U** opens Imagine. In a small window, Skills, Memory and Connections are under **More**
- **Enter** sends, **Shift+Enter** adds a line, **Esc** stops a reply or ends a spoken conversation, **Try again** asks the last question again
- **Ctrl+Shift+M** mutes the microphone
- **Alt+Shift+J** brings JAY to the front from anywhere
- In the workspace: **G** move, **R** rotate, **S** resize, **V** select, **F** fit in view, **Ctrl+G** group, **Ctrl+Shift+G** ungroup, **Ctrl+D** duplicate, **Del** delete, **Ctrl+Z** undo, **Ctrl+Shift+Z** redo
- In Physics: **Space** plays and pauses, **,** and **.** step one picture, **Home** and **End** jump. You can also tell JAY “run the simulation” or “set gravity to the Moon”
- `/help`, `/time`, `/system` and `/models` work without an AI model. `/build` changes the 3D workspace

The core shows what JAY is doing. While it **listens**, your voice flows inwards. While it **thinks**, three lights circle the centre. While it **speaks**, the ring is its real voice, spreading outwards. The arcs around it show live CPU (left) and memory (right).

## Give it a brain

JAY uses [Ollama](https://ollama.com/download) to run AI models on your computer, with no account, API key or cost per message. Install and start it, then say hello to JAY and press **Download**. The recommended model, `qwen3:4b`, is about 2.5 GB.

Choose a model beside the AI core, and download others in Settings. From Ollama, JAY only lists models that run on your computer, so its cloud models are left out.

## Pick a mode

The switch above the message box decides who answers.

| Mode | Who answers | Cost |
|---|---|---|
| **Eco** | Only AI on your computer. Paid models are blocked. | Free |
| **Smart** | JAY picks the cheapest AI that should handle the question well, from your local models and the paid ones you authorised. | Free until you authorise one |
| **Council** | Several specialists work on it together. | Depends on the seats, shown beside the switch |

JAY starts in Eco Mode. For Smart Mode, tick the paid models it may choose in **Connections**. It judges a question by its wording and length, without asking an AI, and mostly knows English words. Not happy with its pick? Choose one model beside the AI core instead. Every reply says which model wrote it.

When a limit is reached, JAY uses a local model. You can change that to trying your other authorised services first, or to stopping. Other errors never make it switch.

## Ask the council

JAY Council gives one question to several specialists: **Research**, **Coding**, **Engineering**, **Creativity** and **Reasoning**. You choose which model fills each seat, and who chairs.

1. Every specialist answers alone.
2. The chair compares the answers, while the specialists critique and score each other without knowing who wrote what.
3. The chair combines the best of it into one final answer.

Each step stays readable afterwards, and finished councils are saved on your computer. It works with one model, but two different ones catch more of each other's mistakes.

In Council Mode you can ask from the chat, and the council then knows the conversation so far.

A council takes two replies per seat plus two from the chair, so three seats make eight. There are no further rounds, so the models can't keep talking to each other. Local models take turns, which can take several minutes on a computer without a fast graphics card. Paid models only join if you pick them, and then they also read the other members' answers. Your saved memories are left out of such a council unless you chose to share them.

## Connect paid AI services (optional)

On the **Connections** page you can add Claude, ChatGPT, Gemini, Grok, DeepSeek, Mistral, Groq or OpenRouter:

1. Create an API key on the service's own site, and copy it. An API key is billed separately from a ChatGPT or Claude subscription.
2. Press **Paste key**. JAY reads it from the clipboard, checks it with the service and clears the clipboard.
3. Tick the models you want. They then appear in Smart Mode and JAY Council.

**Your keys** are encrypted with Keychain on macOS, DPAPI on Windows, or GNOME Keyring or KWallet on Linux. JAY encrypts them with your own account's key as well. They never enter its interface, its logs or its settings files.

**Your spending** has a monthly limit per service, $10 to begin with, and one for everything together if you want. JAY shortens or refuses a reply that could pass it. Costs are calculated from reported tokens and list prices, so set a limit in the service's own account as well.

Three more limits cover all services together: $1 per question (a whole council counts as one), 200 requests a day and 20 a minute. You can change or remove them. Pressing Stop or closing the window ends every running reply.

**Your privacy**: chats with these models are sent to that service. Smart Mode only uses services you authorised, and your saved memories stay behind unless you choose to share them.

## Talk to it

Press the microphone in the message box. The first time, JAY offers to download what it needs, about 120 MB, once. After that it listens, answers aloud and listens again. Everything runs on your computer. What you say is never sent anywhere or saved as sound.

- **"Hey JAY"** works without touching anything. Switch it on in Settings. It keeps the microphone on while JAY is open, so it starts switched off.
- **Interrupt** by talking. JAY pauses, and carries on if it was only a cough. Say "stop" to end a reply and "goodbye" to end the conversation.
- **Mute** the microphone or the voice with the two buttons beside the core. They always show whether the microphone is on.
- **Settings** has the microphone, seven voices, speed, volume, the language you speak and three sizes of speech recognition.

"Hey JAY" won't catch every call, and similar names such as "Hey Jake" sometimes wake it. If it hears itself through loud speakers, use headphones or switch off **Let me talk over JAY**.

If you use a paid model, the text of your question goes to that service, as when you type it. The sound does not.

The voices speak English. For other languages, choose your language in Settings and a voice built into your computer.

### Your own whisper.cpp server

Already running [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on a fast graphics card? Choose **My own whisper.cpp server** under **Speech recognition** and enter its address.

## Show it something

Open **Vision** and turn on the camera, or tell JAY: “Turn on my camera”. “Turn on my camera and create a metal sphere” works too. The bar below it picks the camera and resolution, mirrors the picture, fills the screen and saves photos. The corner shows what your camera really delivers, which can be less than you asked for.

Press **Show JAY** to add the current picture to your next message, then ask about it. Up to four fit in one message. This needs a model that can look at pictures, such as `qwen3-vl:4b` (about 3.3 GB, free, runs on your computer). JAY offers to download it.

**You decide who sees a picture:**

- Video never leaves your computer and isn't recorded. Only pictures you add to a message are looked at.
- **Who may look** starts on a model on your computer. A paid service gets a picture only if you choose it there, for that one message. JAY names the company before you send, and Eco Mode doesn't offer paid models at all.
- If the service reaches a limit, only a model on your computer may take over, never another service.
- In later messages, only models on your computer can still see the picture. JAY's written answer about it is part of the chat, so it does go along if you continue with a paid model.
- Pictures aren't saved with your conversations. After a restart, a note shows that there was one.

The whole frame is sent, including edges the split view cuts off. The small preview shows exactly what goes along.

## Build in 3D

**Studio** shows your model on its own, **Dashboard** shows it over the camera. In Studio, the camera button puts the camera behind it too.

- **Add** any of 12 shapes or a lamp: click it, or drag it to where it should go
- **Select** with a click, add more with **Shift**, or take everything with **Ctrl+A**. A click selects the whole group, a double-click reaches into it
- **Move, rotate and resize** with the handles, or type exact millimetres and degrees. Snapping goes by 1, 5 or 10 mm, 15° and quarter sizes
- **Material:** any colour, matte, plastic, metal or glass, and sliders for opacity, roughness and metal. Wireframe too
- **Hierarchy:** group with **Ctrl+G**, or drag an object onto another in Studio's list. It then moves along
- **Light:** in Studio, select nothing to set the sun, the soft light and the shadows

## Set it in motion

**Physics** takes the scene of your project and shows how it would move: falling, colliding, sliding, swinging and turning.

> **For learning, not an engineering analysis.** The sandbox moves rigid objects with typical material values. Nobody has validated it. It knows nothing of stress, bending, fatigue or safety, so it can't tell you whether a part is strong enough or a machine is safe. The notice stays on screen, and saved tables carry it too.

Start with one of nine examples, such as a crank and piston, gears or dominoes. Each opens as a project of its own. Or build something in Studio and come back.

- **Object:** let it move freely, stand still or follow positions on the timeline. Choose what it is made of, and set its weight, friction, bounce and starting speed
- **Links:** hinge, slider, ball joint, fixed, spring and gears, between two objects or to the world. Hinges and sliders can have limits and a motor
- **World:** gravity from the Moon to Jupiter or your own, ground, air resistance, length of the run and accuracy
- **Timeline:** play at different speeds, drag to any moment, and add pushes, motor changes or a link that comes apart. Impacts are marked by their strength
- **Motion previews:** paths, faint copies, speed arrows, the shapes used for collisions, and a graph of one object

JAY calculates the whole run first and then plays it back. Changes are made at the start of the run, and one is one step to undo.

**How far to trust it:** simple falls and springs are compared with the textbook formula. **Check this run** calculates everything again with steps four times as small and says from when on the two differ. After several collisions they often do, and then the details are chance.

What to know:

- Imported and CAD models that move are calculated as if shrink-wrapped, so their holes and dents are closed. JAY says so when it happens
- Gears are a fixed ratio between two hinges. Their teeth don't push each other
- Up to 200 objects. Many rings or gear shapes touching each other can take longer to calculate than to play

## Make pictures and videos

**Imagine** turns words into pictures and short videos. It belongs to JAY Maker and the plans above. Your own computer does the work with free models, so nothing you describe leaves it, and there is nothing to pay per picture.

1. Choose **Picture** or **Video**, and describe what you want to see
2. The first time, press **Download**. Pictures need about 5.2 GB, videos about 9.3 GB, and the finest videos 5.4 GB more. You can stop and go on later
3. Press **Make the picture** or **Make the video**. You can go on working. **Stop** ends it at any time

You can also just say it: “Make a picture of a red robot in Paris” or “Generate a 5 second video of waves at night”.

| Plan | Pictures up to | Videos up to |
|---|---|---|
| Maker | 1280 × 736 | 5 seconds, 480p |
| Professional | 1920 × 1088 | 15 seconds, 720p |
| Enterprise | 2560 × 1440 | 30 seconds, 720p, also with the full video model |

- **How long it takes depends on your graphics card.** Our test computer has none: there, a small picture took seven to nine minutes, and one second of a quick video between two and three. Large sizes and long videos take hours that way, so start with **Quick**. JAY shows how long the last one like it took
- **Quick** videos, and all videos on a computer without a graphics card, use a much faster decoder that is a little softer
- **Videos have no sound.** JAY makes up to five seconds at once and goes on from the last picture. Things can slowly change in longer ones
- **Make it move** starts a video with a picture you made in JAY
- **Save a copy** gives you a PNG or WebM file. It says inside that AI made it. Please say so too when you show it to others
- What you make is encrypted and stays in Imagine until you delete it. **Full backups and the cloud copy don't include it,** so save a copy of what matters
- JAY refuses sexual and cruel pictures. It looks at your words, and that can't catch everything. Don't make pictures that could hurt or deceive someone
- It needs macOS 26 or newer on a Mac, Windows on an Intel or AMD processor, or Linux as new as Ubuntu 24.04 on one. **Downloads on this computer** shows what is there and removes it

## Bring in your own models

**Assets** is your library of STL, OBJ, GLB, glTF and PLY files. STEP files open in **CAD**, see below. Drop files or a whole folder on it, or press **Import files**. Drop them on the 3D workspace instead, and they also land right there.

- **Your files stay as they are.** JAY keeps an exact, read-only copy with a checksum and never writes to it. **Save original** gives you that exact file back. Changes you make in the workspace belong to your project
- **Every file is checked before it is opened:** its structure, sizes and references. Damaged, cut off or oversized files are refused, and JAY says why. The limits are 200 MB and 2 million triangles
- **Sort** models into folders by dragging them onto a folder's name. Search, rename, and turn the preview with the mouse
- **Add to workspace** keeps the parts, their names and their hierarchy. Each part can be moved, painted, exported and undone like any shape. **Models**, at the end of the row of shapes, has your library at hand
- **Materials** stay: colours, textures, transparency, roughness, metal and coloured points. A colour you pick tints a texture. **Original material** brings back what the file says
- **Size:** the details show the real size. STL, OBJ and PLY don't say which unit they use, so JAY assumes millimetres and you can correct it. Models that are too large or too small for the grid are scaled, and JAY tells you by how much
- **Save a copy as** turns a model into another format in its real size. **Forge → Export** exports the whole scene

An OBJ needs its `.mtl` and textures, and a glTF its `.bin` and textures, so drop those along with it. JAY doesn't read Draco compression, KTX2 textures or point clouds without surfaces. Animated models stand still, and materials with special effects may lose some when exported. JAY never downloads textures a file points to on the internet.

## Design exact parts

**CAD** builds real solids in millimetres, with an engine that is part of JAY. The workspace can also edit meshes with [Blender](https://www.blender.org/download/), which is free and optional. Install it and JAY finds it, or pick it under **Settings → Engineering**. JAY was tested with Blender 4.0 on Linux.

A **CAD design** and a **mesh** are different things, and JAY says which one you have:

| | CAD design | Mesh |
|---|---|---|
| Made of | Steps with numbers, such as "extrude 10 mm" | Triangles |
| Change it | Change any number, at any time | Move, scale, cut, round what is there |
| Round things | Really round | Many small flat pieces |
| Files | STEP, and 3MF or STL to print | STL, OBJ, PLY, GLB, glTF |

- **Features:** extrude, revolve, holes (with sizes for metric screws, counterbores and countersinks), fillets, chamfers, hollowing out, mirroring, repeating in a row or around an axis, and joining, subtracting or overlapping parts. Order matters, and you can change it. A step that can't work is marked and says why
- **Outlines** are rectangles, circles, slots, polygons or a list of points. **Draw it** opens a drawing area: click corner after corner, or drag a rectangle or circle. Points snap to the grid and to other corners. Hold **Alt** to place one freely, scroll to zoom, and drag with the right button to move the view. Curves drawn by hand aren't there yet
- **Measure:** click a face or an edge for its size, and **Shift**-click a second one for the distance and angle between them
- **Assemble:** set position and rotation, let a part **stand on** another, or pick two faces and **Bring together**. **Check overlaps** finds parts that run into each other
- **Section** cuts the model open anywhere. **Exploded view** pulls the parts of a design apart without changing it
- **Drawing** lays out front, top, side and 3D views to scale on A4 or A3, in first or third angle, with overall sizes, hole sizes and a section if you like. Save it as SVG
- **STEP and STP:** drop a file to open it. Parts keep their names and places. Their own sizes are fixed, because STEP doesn't say how a part was made, but you can add features to them. Round shapes stay exact, and freely curved ones are followed to about a hundredth of a millimetre
- **Save as** STEP for other CAD programs, 3MF for 3D printing with names and colours, or STL for programs that know nothing else. Flat pieces stand in for round shapes in 3MF and STL
- **Place in workspace** adds the design as a model. Change the design later, and **Update in workspace** replaces it where it stands
- **Edit with Blender**, at the end of the workspace panel, joins, subtracts, overlaps, rounds, cuts, hollows, simplifies, smooths and repairs meshes. The result is a mesh without textures. Undo brings the old one back

**What the engine can't do yet:** round edges in every place where three or more round shapes meet, or read every STEP file. It says so and leaves your design as it was.

**How Blender is kept safe:** for each job JAY starts the program without a window, in an empty folder of its own, without your add-ons and account details, and stops it after a time limit. It gets checked numbers, never a script, and JAY's part inside it can't open network connections or start programs. That stops Python code. It isn't a full sandbox against a flaw in Blender itself, so be as careful with files from strangers as you would be when opening them there.

**Not there yet:** designing by chat or voice, curves in drawn outlines, reading other programs' own CAD files or colours from STEP, threads, and constraints that keep parts together when one of them changes.

## Make it real with Forge

**Forge** turns the open project into a file for a machine, shows you exactly what that file does, and follows the machine while it works. Start with a **simulated machine**: a 3D printer, a CNC mill, a laser cutter or a robotic arm. It runs inside JAY, can go up to 600 times as fast, and has an emergency stop to try out.

- **Prepare:** choose the machine, the material and the settings. Files for real 3D printers are made by [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer/releases) with its own presets. It is free, and JAY finds it or asks for it under **Settings → Engineering**. JAY makes laser outlines and mills shapes from above by itself. You can also open a G-code file from other software
- **Review:** JAY reads the finished file line by line, whoever made it. You see the path in 3D with a slider, the size of the model and of everything the machine does, the material, time, heat, filament and power. A file that doesn't fit, or that changes the machine's safety limits or settings, can't be started
- **Watch:** progress, the path so far, temperatures, and the machine's camera

| Real machines | Through | Tested with |
|---|---|---|
| 3D printers | OctoPrint | A real OctoPrint 2.0 with its virtual printer |
| Prusa printers | PrusaLink | Its published interface, not a printer |
| Klipper printers | Moonraker | Its published interface, not a printer |
| Printers, CNC mills and laser cutters with a Duet board | RepRapFirmware 3 | Its published interface, not a board |
| Universal Robots e-Series arms | Its dashboard server | Its published interface, not a robot |

**No physical machine has been tested yet.** Watch closely, and begin with something small.

**Who may start a machine:** only you. A real machine starts, or goes on after a pause, only when you confirm three points and then say yes in a dialog of your operating system. It names the machine, the file with its checksum, the size and the material. A yes counts once, for that file on that machine, and only for two minutes. JAY's chat, voice, hand control and AI models have no way to machines, and no AI writes instructions for them.

**What JAY can't do, on purpose:** clear an emergency stop or an error, release brakes, switch a machine on, or change its settings. That takes a person at the machine. **Pause** and **Stop** go through the network and are **not an emergency stop**. Keep the real one within reach, and never leave a running machine alone.

- **Machines and cameras must be on your own network.** Keys are read from the clipboard and stored like API keys, and each goes only to its machine
- **Cameras** show nothing until you allow the exact address. Pictures aren't saved, and no AI model sees them
- **Robotic arms:** JAY starts a program that is already on the robot. It can't see what the program does
- **Bambu Lab printers and GRBL machines** can't be connected. Save the file and use it in their own software

**Not there yet:** drilling cycles and tool changes for mills, engraving pictures, several copies on one bed, and slicing for resin printers.

## Build with words

While **Dashboard** or **Studio** is open, type or say what you want, in English:

- "Create a metallic blue sphere", "Add a 40 x 20 x 5 mm red box called Lid", "Build a row of five cones"
- "Make this cylinder 50 millimetres tall", "Make this object twice as large", "Make it 10 mm shorter"
- "Rotate this object 90 degrees", "Move it two centimetres to the left", "Put it on the floor"
- "Paint the seat green", "Make it transparent"
- "Arrange them in a circle", "Line these up 5 mm apart", "Stack everything"
- "Assemble these components", "Show me an exploded view", "Put it back together"
- "Add the chair" from your assets, "Select the wheel", "Duplicate this", "Delete the gear", "Undo"

JAY carries these out by itself, at once and without an AI model, when the whole sentence is such an instruction. **It** and **this** mean what you selected, and left and right are as you see them. Three measures in a row are width, depth and height.

For anything freer, such as "build a table with four legs, 80 mm wide", your AI model plans the change. Start with `/build` to make sure a message is taken that way, in any section. The reply says what changed, and **Undo** takes back all of it in one step.

- **A model can't run anything.** It only fills in a form: which of 16 commands, for which object, with which numbers. JAY checks every entry against fixed limits and does the work with its own code. A plan with a mistake goes back once for correction. After that JAY changes nothing and tells you why
- **What the model gets:** your request, the last few messages, and the names, sizes, places and colours of up to 60 objects. With a model on your computer that stays there. With a paid model you authorised, it goes to that company like the rest of the chat
- **Small models are fine for a few parts** and get larger things wrong: legs in odd places, parts that don't touch. A larger model helps
- **Assembling** without further instructions stacks loose parts, the widest at the bottom, and groups them. JAY doesn't know which hole a bolt belongs in. Parts of an exploded view go back exactly where they were
- An **exploded view** moves the parts for real, so you can turn it, save it and export it. JAY remembers where they belong

## Use your hands

In **Vision**, turn on the camera and press the hand button. JAY follows both hands and every finger, and shows what it reads:

- **Pinching**, with how far it is closed
- **Pointing** up, down, left, right or at the camera
- **Open palm**
- **Turning your wrist**, with the angle and direction
- **Both hands:** two open palms, or pinch with both as if you held something, then stretch and turn it

Vision only shows your gestures. In the 3D workspace they [move objects](#move-3d-objects-with-your-hands).

- **Calibrate** measures your own hand in three short poses. Useful if JAY misses your pinch or takes a relaxed hand for a flat one.
- **Adjust** has the skeleton, smoothing, sensitivity, and how certain JAY must be to find a hand and to keep following it. Settings has the same.

### Move 3D objects with your hands

On the **Dashboard** or in **Studio**, press the hand button beside the camera button.

| Do this | And this happens |
| --- | --- |
| Point at an object | It lights up |
| Pinch it | You hold it |
| Move your hand | It moves along |
| Turn your wrist | It turns. The first 10° don't count, after that it turns almost twice as far as your wrist |
| Pinch with both hands, spread them or bring them together | It grows or shrinks. A selected object needn't be touched for this |
| Open your fingers | You let go. One grab is one step to undo |

A webcam sees sideways and up well, but can only guess how far away your hand is. So JAY never moves things by distance. You choose the way instead: **Upright** (left, right, up, down), **Floor** (along the grid) or only along **X**, **Y** or **Z**. The keys `X`, `Y` and `Z` lock and unlock an axis. A locked object also turns around that axis.

Mouse and keyboard always work, and win: a click on the 3D view makes your hands let go. `Esc` puts back what you are holding, except in full screen, where it leaves full screen.

It works best with your whole hand in view, good light and one person in the picture. Lines that jump mean it isn't sure. The panel shows how many pictures a second your computer manages: below about 15, the skeleton visibly trails behind quick movements. **Adjust → Use the graphics card** can make it a good deal faster. Turn it off again if hands jump, or if a local AI model gets slower.

**Everything runs on your computer**, free and without an internet connection. Pictures are looked at in memory and dropped. JAY uses MediaPipe 0.10.35 on purpose: from version 1.0 on it reports usage to Google.

## Let it use your computer

JAY can open applications, find files, read documents, open websites, create folders, tidy up and remind you. Say or type it:

- "Open Blender", "open wikipedia.org", "search the web for PETG temperatures"
- "Find my invoice PDFs", then open a result or ask about it
- "What does lease.pdf say about the deposit?"
- "Create a project folder called Balcony lamp in Documents"
- "Move costs.xlsx to Balcony lamp", "rename scan1.pdf to lease.pdf"
- "Remind me tomorrow at 9 to call Sam", "remind me every Monday at 8 to water the plants"

**You approve first.** Under **Computer** you choose the folders JAY may look in, the applications it may start and, if you like, websites. It sees nothing else, and leaves out hidden files and files that look like keys or passwords. A folder starts as look only.

**You set each permission:** off, ask first or without asking. At the start JAY asks before nearly everything. Only finding files and setting reminders go ahead by themselves. Opening files always asks. Renaming and moving also shows the full paths in a second window. Only a click on the card counts as a yes. **Pause everything** stops it all at once.

**What it can't do:** JAY has no terminal and can't run commands, delete files, replace a file, or click and type in other programs. An AI model can only suggest steps from a short fixed list, such as "open this approved application". JAY checks each step itself, and your permissions decide the rest.

**Activity** lists what JAY did, what it was refused and what you turned down, for 180 days at most. It is written before JAY acts, and without it JAY doesn't act. New folders, renames and moves can be undone there.

**Documents:** PDF, Word, Excel, PowerPoint, OpenDocument, text, Markdown, CSV and code. Ask by name, or add one with the document button. You choose which model reads it. On this computer the text stays here, and a paid service gets it only when you send that message. In a long document JAY reads the parts that fit your question and says how many pages it read. Scanned PDFs are pictures without text, so JAY can't read those, but you can show it a page on your screen.

**Your screen** is off until you turn it on. Then press the screen button and pick one window or screen. The picture waits beside your message until you send it, and is never saved. With a local vision model you can also share for 15 minutes: JAY then takes a new picture with each message, and a bar with **Stop** stays in sight.

**Good to know:**

- JAY has to be open to remind you. What came due while it was closed shows up when you open it
- Requests like the examples need no AI. For looser sentences a local model works out what you mean, so without Ollama JAY only knows the plain ones, in English
- macOS asks for Screen Recording permission the first time. On Linux with Wayland, your desktop shows its own window to pick from

## Teach it something new

Ask for something JAY can't do, such as "make a QR code for my website", and it says so and offers to build a skill for it. Or open **Skills** and describe one yourself.

You watch it work: it looks at what it has already, searches npm for free packages, designs the skill, writes the code and its tests, and repairs what fails. Then you can read the code, try it out and decide. **Nothing is installed until you say yes** in a dialog that lists what the skill may do.

Installed skills answer in the chat, in your own words or as a command like `/make-qr-code`. In the **Library** you can use them, switch them off, change the code, update packages, ask for improvements and go back to any earlier version.

**How it is kept apart:** a skill runs in a sandbox that is started for one job and closed afterwards. It has no access to your files, keys, programs or devices. It gets what you type, the files you pick for that run, and only the websites you approved. Packages are checked against npm's fingerprints and known weaknesses, and their install scripts never run.

**Good to know:**

- The model matters. Small everyday models manage simple skills and fail at harder ones. A model made for code, or a paid one you connected, does much better. JAY takes at most 12 replies for one skill, plus one council if you ask for it, and you pay your provider for those of a paid model.
- With a paid model, your wish, the code and the test results go to that company. On npm, only package names and a few search words are visible.
- Tests show that a skill does what its tests say, not that it is right about everything. Check results that matter.
- A skill works with text, files and websites. It can't change JAY itself, start programs or control devices.

## When something breaks

JAY looks after itself with **ULTRON**, the pulse icon in the title bar. Administrators see it, and the first account is one.

**Health** shows how JAY is doing right now: memory, processor, window, disk and errors. **Problems** lists what went wrong, with the likely cause and the line of code it came from. **Repairs** is where JAY mends its own code:

1. Open a problem, or describe one, and choose **Investigate**. A model reads the parts of JAY's source it needs and writes a repair, usually with a test. JAY Council can advise first.
2. Read the change. **Approve the test** makes a copy of JAY and runs all tests there, before and after the repair, builds it and starts it once, hidden.
3. **Install and restart** saves everything as it is, as files and as a Git commit outside of your branch, and puts the repair in place.
4. JAY watches it for ten minutes. If something breaks, or JAY doesn't start, the old version comes back by itself.

Nothing runs and nothing changes without your yes, and every repair stays in the history. You can undo it, save a report, or file one with your projects.

**If JAY doesn't start** three times in a row, it goes back to the last version that worked, and otherwise starts in safe mode. It never restarts itself more than three times in ten minutes.

Good to know:

- Repairs need JAY's source and its development tools, so they work when you run JAY from source with `npm start`. A JAY from an installer has no source: it shows its health and problems and recovers from crashes, but can't repair or replace itself. If it doesn't start any more, install it again over the old one.
- Large models made for code do much better than small ones. A paid model gets the error and parts of JAY's source, never your own work.
- Repairs can't change what protects you, such as accounts, keys, permissions and machines, or ULTRON itself. Those need a person.
- The copy has no access to your files or the network while tests run. The one hidden start has no such limits, so read a repair before you test it.
- About 120 of JAY's tests need more than the copy may do, and can't be checked there. Passing tests make a repair likely to be right, not certain.

## New versions

JAY looks for a newer version twice a day and fetches what changed. A line at the top tells you when it is ready. **Restart and update** saves your work and starts JAY again with it. Nothing changes until you press it, and closing the line is fine too: the version waits under **Settings → About and help**, where you also find what is new, **Look now** and the switch.

If a new version doesn't start on your computer, JAY goes back by itself, tells you, and waits for the next one. In Local-only mode JAY doesn't look.

## What JAY remembers

Conversations, 3D scenes, CAD designs, councils and memories are in one SQLite database on your computer. It is encrypted, and nothing is uploaded unless you switch on the cloud copy. Work from earlier versions of JAY moves over by itself.

**Memories need your yes.** Say "Remember that I use metric units", or mention something like "I prefer PETG", and JAY asks whether to keep it. Answer "yes" or press **Remember**. Under **Memory** you can edit each one, pause it or forget it. JAY refuses what looks like a password, a key or a card number.

**JAY looks back.** When your question fits an earlier conversation or project, a local model gets a piece of it, and the reply shows links to what was used. Cloud services and the council never get these. Memories go to cloud services only if you allow it under Connections. You can switch both off under Memory.

**Projects** can go into folders: drag them onto a name. JAY saves as you work and keeps older versions: the last 24 hours, then one per hour, day and week, up to 100. Versions you name stay for good. **Go back** keeps the current state too.

**If something goes wrong:**

- After a crash JAY opens where you were, with the message you were typing. You can lose the last second or two
- A damaged database is set aside. JAY goes back to the newest good backup and adds what it can still read
- JAY makes a backup every hour while you work, and keeps the last one of seven days and of four weeks. They are on the same disk, so also use **Save a full backup** now and then. That file holds your 3D models too, is encrypted, and opens on another computer with the password or recovery code you had when you made it

**It's your data.** Search everything, export it as Markdown or JSON, or delete it. Deleted work stays in the bin for 30 days. After that, or when you delete it for good, it is also removed from versions and backups. Forgetting a memory does that at once, but a conversation where you said it stays until you delete that as well. Copies you saved elsewhere are yours to delete.

**Good to know:**

- Dates, sizes and the number of things you saved are readable in the database. What you wrote and made isn't
- Backups you saved elsewhere with an earlier version aren't encrypted. Make a new one and delete those
- What you export, and originals you save, are ordinary readable files
- A full backup has no API keys, settings, machines or usage, and no pictures or videos from Imagine
- Search looks for words and beginnings of words, not for meaning

## Keep a cloud copy (optional)

JAY can keep a copy of your library on JAY's server, which runs at [Supabase](https://supabase.com), so your other computers have the same one. JAY itself still works from the file on your computer, also without the internet.

First sign in under **Settings → Online account and plans**. Then switch on **Keep the copy up to date by itself** under **Settings → Cloud copy**, here and on your other computers. Signing in alone copies nothing.

- **Copied:** memories, conversations, 3D scenes, CAD designs, councils and their folders. You choose which
- **Never copied:** API keys, settings, machines, imported 3D model and STEP files, pictures and videos, older versions and the bin
- If two computers change the same thing before they sync, you keep both
- **It isn't end-to-end encrypted.** Each account can only read its own rows, but whoever runs JAY's Supabase project can read everything in it
- **Delete the cloud copy** empties it. What's on your computer stays


## Make it yours

Everything is under **Settings**:

- **Personality:** JAY's manner, humour and length of answers, what it calls you, and wishes in your own words. How well a model follows them depends on the model
- **Appearance:** six themes, one of them light and one with high contrast, three text sizes, and less motion
- **3D quality:** Automatic, Fast, Balanced or Fine. Automatic looks at your graphics card, processor and memory and picks Fast or Balanced. It changes the picture, never your models
- **Gestures:** which hand counts, whether turning and resizing work, and what an open palm does
- **Shortcuts:** click one and press new keys, or switch it off
- **Privacy:** what can leave your computer right now, and switches for the camera and microphone

**Local-only mode** is there too. JAY then sends nothing over the internet: no paid AI, cloud copy, downloads, websites or web searches, and no Ollama or Whisper on another computer. Links you click still open in your browser, and Forge still reaches machines on your own network, so you can always stop one.

## Who can open JAY

You open JAY with an email address and password. When you create the account, you choose where it works:

- **On all my computers:** JAY's server keeps your email address and a hash of the password, so you can sign in anywhere
- **Only on this computer:** nothing leaves it, nobody checks the address, and it needs no internet

On a computer you used before, both open without the internet. **Remember me** fills in your address the next time and keeps the online part signed in. JAY still asks for the password, because it unlocks your work.

- **Your password encrypts your work:** conversations, projects, models, settings and API keys. JAY keeps only a hash made with Argon2id. You enter it each time JAY starts
- **Save the recovery code.** It is the way back if you forget your password. An email can reset an online account, but never unlock the work on a computer. Every computer has a code of its own for that
- **JAY signs you out** after 30 minutes without anyone at the computer, and after 24 hours at the latest. Reminders and "Hey JAY" wait until you are back
- **Others can have their own account.** They can't read your work, and you can't read theirs
- **After five wrong passwords** there is a wait that grows to 15 minutes
- **Settings → Your account** is for a new password, a new recovery code, your activity and deleting everything

The first account is the **administrator**. The shield at the top opens **Security**: sign-ins, failed attempts, alerts, accounts and roles, administrator actions, and checks JAY runs on itself. Changes there ask for your password again.

**What this doesn't stop:** someone who controls your computer's own user account, or malware on it, could change JAY itself. Keep the computer locked, updated and its disk encrypted.

## Your account on several computers

Install JAY on the other computer and sign in with the same email address and password. Your plan and rights come along. **Your projects, files and API keys don't:** they stay on the computer you made them on. To have the library on both, switch on the [cloud copy](#keep-a-cloud-copy-optional) on each.

**Settings → Online account and plans** shows where you are signed in, and signs out a computer you lost. If your account is only on this computer, create an online one there. Community works without one. Giving you a plan, paying for one, and the cloud copy need it.

- **A new password** counts everywhere. Your other computers are signed out, and each asks once for the old password to unlock its work
- **You stay signed in online** for 30 days without use, or 7 or 1 if you choose so on the web page, and never longer than 180 days
- **JAY's web page** has your account too, in any browser: devices, activity, password, recovery code and deleting the account. Your work isn't there. Whoever runs JAY tells you its address

Then subscribe to a plan if you like. Without one you have Community, which is free.

Do you run JAY's Supabase project yourself? See [Running JAY for others](RUNNING_JAY.md).

## What it costs

There are four plans. Each has everything of the one before:

| Plan | Price | What it adds |
|---|---|---|
| **Community** | Free | Local AI, a council of three, voice, camera vision, hand tracking, 3D modelling and exact parts, simulated machines, simulations of up to 10 seconds, your own API keys, projects and the cloud copy |
| **Maker** | £4.99 a month or £49.99 a year | Drawings, overlap checks, STEP import and editing with Blender. Simulations of up to 30 seconds. Pictures, and videos of up to 5 seconds |
| **Professional** | £9.99 a month or £99.99 a year | All five specialists in the council, real machines and OrcaSlicer, simulations of up to 60 seconds. Full HD pictures, and sharper videos of up to 15 seconds. Automation is planned, but not built yet |
| **Enterprise** | £19.99 a month or £199.99 a year | A team: you and up to 4 others share the plan. Simulations of up to 3 minutes. Extra large pictures, and the finest videos of up to 30 seconds |

Community is free and needs no online account. The others cost money and belong to an online account, which is free to create. JAY's administrator can also give someone a plan for free. If **Settings → Online account and plans** says that payments aren't switched on yet, nobody can subscribe until JAY's owner starts them.

**Subscribing:** press **Subscribe**, and pay on the page of Stripe that opens in your browser. JAY never sees your card. The plan opens by itself a few seconds later, on all your computers. It renews until you cancel. With **Manage or cancel** you can change the plan, the card, or cancel. A cancelled plan runs to the end of what you paid for. If a renewal fails, Stripe tries again for a while, and your plan stays open for a week.

**A team** shares one Enterprise plan between five people, you included. It costs nothing extra:

1. Under **Settings → Online account and plans → Team**, give it a name and press **Make a team**
2. Press **Invite someone** and send the code to that person yourself. It works once, for seven days, and JAY shows it only that one time
3. They sign in online, enter the code in the same place and press **Join the team**. They have Enterprise at once

You see the email addresses of your people and can remove them at any time. They see the team's name and your address, but not each other. Nobody sees anyone's work: a team shares the plan, not projects. If your Enterprise plan ends, the team's does too. It opens again when you have the plan again. Someone in a team can't pass the plan on, and can be in only one team. A plan they pay for themselves goes on until they cancel it.

Whatever plan you have, you can open, export and delete your own work, and watch, pause and stop your machines.

**Paid AI services are separate.** What they charge for your API key is between you and them. No plan includes it, and JAY adds nothing to it.
