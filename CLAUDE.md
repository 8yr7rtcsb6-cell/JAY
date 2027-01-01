# JAY

A local-first desktop AI assistant: Electron, React, TypeScript (strict) and Tailwind CSS 4.
The AI runs on the user's own machine: Ollama for chat, whisper.cpp for speech to text, Piper voices for speech.
People can also connect paid services (Claude, ChatGPT, Gemini and others) with their own API keys.

## Commands

- `npm install`: install dependencies and the Electron binary
- `npm run dev`: launch the app with hot reload (restart it after changing `src/main` or `src/preload`)
- `npm run build`: typecheck and build into `out/`
- `npm start`: build and launch the production version
- `npm test`: unit tests. One file: `npx vitest run tests/history.test.ts`
- `npm run typecheck`
- `npm run prices`: refresh the bundled price list for cloud models
- `npm run build:web`: build the web page into `dist/web`, ready to upload
- `npm run web`: serve that build on http://localhost:8788, with the same worker as online
- `npm run licences`: write `docs/THIRD_PARTY.md` anew, after every change to the dependencies
- `npm run package -- linux-x64 win32-x64`: build installers into `dist/`, after `npm run build`
- `npm run release`: make the signed update for installed JAYs in `dist/release`, needs `JAY_UPDATE_KEY`

Run `npm run build` and `npm test` before calling work finished. For visual changes, launch the app and look.
JAY turns on Chromium's sandbox for every process, and that refuses to run as root. In a container, launch it as an ordinary user with `xvfb-run -a npm run dev`. Never add `--no-sandbox`.

## Principles

1. **Free and open source first.** Dependencies need an OSI-approved licence. No paid API or online account may be required for any core feature. JAY opens with an account that can stay on one computer, is free and needs no internet. Cloud services are an optional extra.
2. **Local first and private.** No telemetry, analytics or remote assets. The configured Ollama server, and a Whisper server if the user set one up, are the only things the app contacts on its own, next to GitHub, which is asked for a newer JAY twice a day while `autoUpdate` is on. Machines and their cameras on the user's network are contacted only while Forge is open. Speech models, voices and the models for pictures and videos come from Hugging Face, and the program for the latter from GitHub, only when the user presses Download. The npm registry is asked when the user starts an invention with packages or looks for updates, and a skill reaches only the sites it was approved for. Websites open in the user's own browser, never inside JAY. Local-only mode blocks everything but this computer and machines on the user's network. JAY’s server is contacted only for an online account, and gets the library only after the user switches the cloud copy on. A cloud service is contacted only when the user connects or tests it, or picks, seats or authorises one of its models. Bundle fonts through npm.
3. **Honest interface.** Show real data or nothing. No placeholder numbers, fake activity or buttons that do nothing.
4. **Few dependencies.** Prefer the platform or a small function to a new package.

## Architecture

```
launcher/       Runs before JAY: counts starts, picks the version, brings back a working one. Never built.
src/shared/     Types, IPC contract, defaults. Imports nothing from the other folders.
src/preload/    Exposes the JayApi contract as window.jay. No logic.
src/main/       Node side.
  assistant/    Routes messages: "/command" to a skill, the rest to the AI provider
    providers/  AI backends: ChatProvider (ollama.ts)
    skills/     Local commands that implement Skill
  voice/        Speech: wake word, listening, Whisper, Piper, downloads
  council/      JAY Council: the steps, prompts and how much each model reads
  cloud/        Paid services: key vault, adapters, prices, spending limits, usage
  computer/     Applications, files, documents, websites, reminders and screen: permissions, offers, activity log
  assets/       3D asset library: checks, exact copies of the originals
  cad/          JAY's own CAD engine: solids, features, drawings, STEP. Runs in a worker thread
  engineering/  The workshop for CAD and Blender, OrcaSlicer: finding programs, one process per job, STEP originals
  media/        Pictures and videos: downloads, the program that makes them, joining WebM files, what is refused
  forge/        Machines: reading and writing G-code, slicing, links to machines, the approval before a start
  skills/       Skill Inventor: stages, sandbox, packages, versions
  ultron/       ULTRON: what breaks, why, repairs of JAY's own code, recovery
  security/     Accounts on this computer, encryption, the security log and its checks
  memory/       The library: SQLite, versions, backups, search, recall, export
  account/      The online account: signing in, the way in for both accounts (`portal.ts`), administration
  sync/         Talking to JAY's server, and merging the optional cloud copy
  update/       Finding and fetching newer versions of JAY
  services/     JSON files, settings, checks for saved entries, system telemetry
  ipc/          Handler registration and input validation
src/renderer/src/
  app/          App shell, section list
  features/     door (the first page, here and on the web), security (recovery code, the Security page), stage (3D workspace), vision (camera), hands (tracking), forge (machines, files for them, export), imagine (pictures and videos), cad (exact designs), assets (3D files), computer, skills, council, physics, projects,
                memory, connections, settings, setup (first start), jay (right half), core (animated AI core), chat, voice
  components/   Reusable UI
  stores/       Zustand, one store per subject
  lib/          Helpers, and physics/ with the simulation
resources/voice/  Bundled wake word and speech detection models, see its NOTICE.md
resources/hands/  Bundled hand model, see its NOTICE.md
resources/engineering/  The Python worker that runs inside Blender
src/web/        The web page: signing in, the account and the administration (`page/`), and the gateway that holds the cookie
supabase/functions/jay/  JAY's server: accounts, sessions, limits, roles, the cloud copy
supabase/migrations/  Its database
docs/           What users read. Also shown in Settings → About and help
packaging/      electron-builder with its own packages, icon and licence text
scripts/        Prices, licences and installers
tests/          Vitest
```

### Layout

`SplitView` divides the window. The left half follows the navigation, the right half is always `JayPanel`.
Dashboard, Vision and Studio are views of one `Stage`: the camera with the transparent 3D canvas on top.
Switching between them fades layers, so keep them in the same component and under the same `key` of the `Boundary` in `App.tsx`. A new key rebuilds the WebGL workspace, which takes a second. The other sections use `Page`.

### Speed

JAY runs on every main kind of computer, so it has to be quick on the slowest. `tests/speed.test.ts` guards what is loaded before it is needed.

- **The sign-in page loads alone.** Nothing it imports may lead to `three` or a store that needs it. `App` is read while the password is typed.
- **Sections load on demand** through `lib/onDemand.tsx`, and quietly once JAY is idle. Don't use React's `lazy`: it holds new content back for 300 ms.
- **Heavy libraries in the main process** are imported where they are first used, as in `cloud/anthropic.ts`. Many small files cost the most at a start.
- **Nothing asks for a frame while it waits.** The core at rest waits with a timer, 3D draws on demand, and a poll with the same answer as before must not change a store.
- **A renderer of your own** calls `trustShaders()`, or three.js waits for the driver after each shader. `graphics()` in `lib/webgl.ts` makes one context to find out about the card, so ask it.
- `lib/computer.ts` picks the 3D quality for `auto`. Changes for slow computers belong there, not in the views.
- Measure before and after, on the same computer and in the same way, and say which computer it was.

### 3D workspace

`stores/studio.ts` owns the scene (`objects` and `light`), the selection and undo. `WorkspaceLayer` draws it with React Three Fiber. `shared/scene.ts` has the types, `stage/tree.ts` the hierarchy as pure functions.

- Every object has a `parentId`, and its position, rotation and scale are seen from that parent. `attach` changes the parent without moving the object. `repairTree` runs on load, because a circle would make objects vanish.
- **One action is one step to undo.** The gizmo changes only the drawing while dragging and tells the store once at the end. Sliders and colour pickers are merged by `gradual()`. Typed values never are.
- The canvas draws on demand (`frameloop="demand"`), so an idle workspace costs nothing. Whatever changes three.js directly must call `invalidate()`.
- The canvas is transparent. `ShadowFloor` shows nothing but shadows, so they also fall on the camera picture. It changes a three.js shader, so look at shadows after updating three.js. Keep `scene.background` empty.
- A single shape snaps to the grid. Groups and several objects move by whole steps, because their middle is rarely on it.
- Only the first four lamps cast shadows. Each shadow map takes one of the 16 textures a material can count on.
- Geometry is shared through `geometryFor` and never disposed.
- Every `<Canvas>` sits in a `Drawing` (`components/Drawing.tsx`). A graphics card may refuse a context for a moment, and React Three Fiber then throws into the section around it.
- `@react-three/drei` is left out on purpose. It brings a second MediaPipe and much more, for controls that three.js already has in `three/addons`.
- Units are millimetres with Y up. STL export turns the model Z up, GLB export converts to metres. Lamps aren't exported.
- Edits to the scene are saved to the open project automatically by `stores/projects.ts`.

### Physics

A sandbox on the scene of the open project. `shared/physics.ts` has the set-up that is saved with it, `lib/physics/` the calculation without any React, `stores/physics.ts` the recording and playback, `features/physics/` the interface.

- **Never let it look like an engineering analysis.** The notice is always visible while the section is open, exports start with `EDUCATIONAL`, and the persona says the same. Don't add stress, safety factors or words such as "verified", "safe" or "certified". Results that can't be trusted say why.
- `planFor` turns the scene into a plain plan, `simulate` runs that plan with Rapier in `worker.ts`, and only the worker may import Rapier, because it is 4.7 MB.
- **The run is recorded, then played.** Time 0 is the set-up and the only moment that can be edited. Playback sets matrices directly and never touches the scene store, so it can't end up in undo or in a saved project.
- Units are mm, g and s, so a newton is `NEWTON` (1e6). Angles are radians in data and degrees or rpm on screen.
- Every set-up change goes through `setPhysics`, so it is one step to undo. Deleting an object drops its links and events, duplicating copies them.
- Collision shapes come from `solidOf`. Moving meshes become one convex hull, and the interface says so. Keep hulls at few corners: rings and gears have many pieces, and contacts between them cost the most.
- `book.ts` compares a run with a formula. Add a case only when the formula really applies to the whole set-up.

### 3D assets

Dropped files → `lib/models/gather.ts` (finds what belongs together) → main `assets/check.ts` (structure) → `assets/store.ts` (copy) → `lib/models/load.ts` and `normalise.ts` (parse) → preview → library. `stores/assets.ts` runs the steps and holds opened models.

- **Originals are never written to.** `assets/<id>/original` in the account's folder holds the exact bytes, sealed and read-only, and `read` compares their SHA-256 every time. The user gets one back with "Save original", never by opening the folder. An import that can't be opened is removed again.
- **Check before parsing.** The three.js loaders trust the counts in a file. A new format or glTF feature needs a check in `check.ts` first, with a broken file in `tests/assets.test.ts`.
- **Order is a contract.** A scene object of kind `mesh` points to `source: { asset, mesh, scale, up }`, and `mesh` is a position in what `normalise` returns. Changing which bodies it returns, or their order, breaks saved projects.
- `bake` turns a body into millimetres with Y up, so an imported object has scale 1 like a shape, and the gizmo, hands and inspector need no special case. Ask `geometryOf` and `sizeOf` in `stage/body.ts`, and `isSolid`. `isShape` means built-in shapes only.
- An object stores only the material fields the panel shows. `dress` puts them on a copy of the file's material, which keeps textures and the rest.
- Models nothing shows any more are closed beyond 2 million triangles (`lib/models/idle.ts`). Always go through `ensure`, which opens them again.
- Large bodies have a search tree (`three-mesh-bvh`), because hand tracking looks for objects many times a second.

### CAD and Blender

`stores/cad.ts` → `window.jay.cad` → `engineering/workshop.ts` → `cad/client.ts` → `cad/worker.ts` → `cad/tasks.ts`. Meshes go to Blender instead, through `runner.ts`, which is optional.

- **The engine is JAY's own.** The user asked for that, so never add OpenCascade, FreeCAD, Manifold, a CAD package or part of one. FreeCAD may check results on a developer's computer, and nothing in JAY may need it.
- **A CAD design is data, a mesh is triangles.** `CadDesign` in `shared/cad.ts` is a list of features with numbers. What lands in the workspace is a mesh, and `made` on its asset says which design it came from. Never call a mesh a CAD design.
- **A solid** (`solid.ts`) is a closed set of flat facets that share corner numbers, and every facet knows the true `Surface` it lies on. So radii, axes, areas and volumes of planes and round shapes are exact, although the picture has at least 48 pieces per turn. Where two round shapes cross, the line is only as exact as the facets. Don't promise more.
- **Every operation ends closed or is refused.** `isClosed` is checked, and a `Refused` with a code from `messages.ts` tells the user why. Never hand on a body with a gap.
- **Corners are equal by identity, not by nearly the same numbers.** Two points with a difference in the twelfth decimal made holes before. Tolerance is `NEAR`, in one place.
- **The worker** starts with the first design, keeps bodies and finished steps, and ends after five idle minutes, so it costs nothing at a start. Only `keep.ts` and `client.ts` may be imported from the rest of the main process: everything else in `cad/` would land in the first bundle. Long loops call `pause()`, or a cancelled job goes on until it is ended.
- **STEP:** `stepText.ts` reads the format, `stepRead.ts` the shapes, `sheets.ts` and `curves.ts` free surfaces, `stepWrite.ts` writes. Files are hostile: every loop over something from a file needs an end. Originals are kept exactly, read-only and with a checksum, and their bodies become a `body` feature. Bodies from the time of FreeCAD are read again from the original (`steps.renew`). The order of parts and bodies is a contract, because designs store the index.
- Worker errors are codes. `messages.ts` turns them into sentences, and `where` points to the part and step.
- CAD has Z up, the workspace has Y up. `glbOf` and `meshTools.ts` turn between them. Rotations go around the fixed X, then Y, then Z axis, in the engine and in `lib/cad/place.ts` alike.
- `cad/viewer.ts` keeps the order of faces and edges from the engine, because a pick is a position in that list. Edges for a fillet are picked from the part as it was before it (`beforeFeature`) and saved as places, not as positions.
- `lib/cad/sketch.ts` is drawing without React, `SketchPad.tsx` the area. `lib/cad/printing.ts` writes STL and 3MF, where neighbours have to share corners.
- **Blender gets data, never code.** A job is a `job.json` with a task from a fixed list, checked by `parseMeshStep`. No macros, expressions, file names or Python from anywhere. One process per job, in an empty folder under the account's `jobs`, with a bare environment, a time limit and its own process group. `guard.py` closes network and programs for Python. It doesn't cover the C++ side, so don't promise a full sandbox.
- Tests with real programs run when they are on the `PATH` and are skipped otherwise.

Tests: `cadEngine.test.ts` and `cadShapes.test.ts` (geometry against results worked out by hand), `cadWorkshop.test.ts` (measuring, drawings, STEP, the thread), `cadSketch.test.ts`.

### Forge

`stores/forge.ts` → `window.jay.forge` → `forge/forge.ts`, which holds the machines, files and log and owns every rule below. `shared/forge.ts` has the types and `checkJob`, which the window shows and the main process enforces.

- **A person starts every real machine.** `askPerson` in `forge.ts` is the only way, for a start and for going on. It opens a dialog of the operating system, which the window can't answer. Never add a setting, a shortcut or a remembered yes. Afterwards machine, file and checksum are checked again, and `approve` is asked anew every time.
- **No AI near machines.** Nothing in `assistant/`, `council/`, `voice/`, `shared/workspace.ts`, the chat, voice or hands may import or call Forge. A test reads the source to make sure. JAY's generators are plain code with fixed recipes (`RECIPES`), and no model may write or edit G-code.
- **Never clear what stopped a machine.** No code for resetting a fault, unlocking a protective stop, releasing brakes, homing, powering on or restarting firmware. Faults are shown with words that send the user to the machine. Never call Pause or Stop an emergency stop. The simulator has one, because it is the machine.
- **Trust the file, not its maker.** `readGcode` reads every line of every file, also OrcaSlicer's and JAY's own, and `rules.ts` refuses codes that change limits, settings or run other files. Unknown codes are shown to the user. Refuse a line that can't be read rather than skip it.
- A file belongs to one machine and is stored with its SHA-256. `layers` and `carry` files are `simulationOnly`.
- **Pause and Stop are sent first**, before anything else is asked or written. If one fails, the message sends the user to the machine.
- Every link in `forge/links/` uploads without starting, checks what the machine has ready, then starts. States that aren't known are never `idle`. A machine that is still pausing is `busy`, because OctoPrint ignores being told to go on.
- `http.ts` reaches only addresses on the user's own network, checked after looking up the name, and follows no redirects.
- A camera is allowed for one exact address, and changing the machine's address takes that and the key away. Pictures go to the window only.
- `slicer.ts` gives OrcaSlicer complete settings in an empty folder. `presets.ts` leaves out scripts and print servers (`LEFT_OUT`).
- Reading and writing G-code runs in a worker thread (`compute.ts`). `generate.ts` keeps the mill out of the model, and the tests measure that. Run them after any change there.
- PrusaLink, Moonraker, Duet and Universal Robots were written from their documentation and are tested against stand-ins. Say so until somebody has tried a real one.

### Building with words

`chat.ask` is the way in for typed and spoken messages. `lib/runStageCommand.ts` tries the grammar in `lib/stageCommands.ts` first. If that says null and `lib/buildRequest.ts` sees a possible instruction, `chat.send` adds the scene (`lib/workspaceView.ts`), and `assistant/planner.ts` asks a model for commands. They come back as a `build` event, and `studio.run` carries them out.

- **Never run what a model writes.** There are two exceptions and no more: the sandbox described under Skills, and a repair of JAY itself after two approvals, described under ULTRON. No `eval`, no scripts, no formulas, no new command that takes code, a path or an address. A model only fills in data for `COMMANDS` in `shared/workspace.ts`.
- **One gate.** Commands from the grammar and from a model go through `parseCommands`, which refuses unknown fields and numbers out of range. The main process checks a plan, and the window checks it again. `runCommands` in `stage/commands.ts` is a pure function that does everything or throws a `Refusal`, so a request is one step to undo or nothing.
- **At most two requests per plan:** one attempt and one correction. They share the question's `QuestionSpend`, and only a limit hands over to another model. Pictures never go along.
- A model knows objects as `o1`, `o2` and so on. Real ids stay in the window. Names in the scene are data from files and people, so the prompt calls them labels.
- Report what `runCommands` did, never what the model claims.
- Ollama writes required fields in alphabetical order, then optional ones. Small models can't go back, so name a field so that what is decided first comes first. That is why it is `analysis`, `answer`, `commands`.
- Sizes and places come from `stage/bounds.ts`, which is exact for turned objects too. "Tall" means as seen in the scene, or the object's own side when it is turned by an odd angle.
- An exploded view sets `home` on each part, in the parent's coordinates. Whatever changes a parent has to carry `home` along, as `attach` does.
- `create` from the grammar also works outside of the workspace and opens Studio, but not in CAD and Forge. Every other command needs the workspace on screen.
- A grammar rule must match the whole sentence, or questions to the AI get swallowed. Add sentences it must ignore to the tests as well.
- In Council Mode the local model plans. If the message was an ordinary question after all, `aside` hands it to the council.

### Models

- Through Ollama, JAY only offers models that chat on this computer. `ollama.ts` hides cloud models and embedding models, and `isModelName` refuses cloud names. Keep it that way.
- `assistant/downloads.ts` runs one download at a time through Ollama. A cancelled download continues where it stopped.
- `Try again` replaces the last exchange, so it also works for comparing models.
- **Half a reply is an error.** Every backend must see the service's own end mark, or throw `brokenOff`. Test a new one with a stream that just stops.

### Modes

`settings.mode` decides who may answer. The interface shows it, the main process enforces it.

- **Eco:** local models only. `providers/router.ts` refuses every cloud request, whoever makes it. This is the default.
- **Smart:** `assistant/smart.ts` reads the question with plain rules, never with a model, and picks the cheapest candidate that is strong enough. Candidates are the local models and `smart.authorised`. `smart.pinned` fixes one model instead.
- **Council:** the chat hands the message to JAY Council. The chat message and the council share one id, and `followCouncil` in `stores/chat.ts` copies the final answer over.
- **Fallback** happens only on a `ProviderError` with code `limit`, only before any text, and only as `smart.fallback` allows. Each candidate is tried once. In a council only a local model steps in, because other services may not have been seated.

### Cloud services

`providers/router.ts` sends a request to Ollama or to `cloud/cloud.ts`. Cloud models have ids like `anthropic::claude-opus-5-6` (`shared/providers.ts`), and people see `modelLabel(id)`.

- **Never use a cloud model without permission.** The user picks it, seats it or authorises it for Smart Mode. JAY Council seats only local models until the user picks another.
- **The interface always says when a chat leaves the computer.** Saved memories stay behind unless `shareMemories` is on.
- **Limits are enforced before sending.** `planReply` caps the reply so its worst case fits the budget, and `reserved` counts replies that are still running. Keep reading the budget and reserving from it in one step, without an `await` between.
- `caps` limit the cost of one question and the requests per day and minute. Requests of one question share a `QuestionSpend`. `requests.json` holds send times only.
- No client may retry by itself (`maxRetries: 0`), or requests go uncounted.
- A model without a known price can't be used while a limit applies. Never guess a price.
- Every reply that reached the provider is recorded, also when it was stopped. `usage.json` holds counts and money, never text.
- `prices.json` is generated from LiteLLM's MIT-licensed list. Don't edit it by hand.

### JAY Council

`council/council.ts` runs four steps: every seat answers alone, then the critiques and the chair's comparison, then the chair's final answer. Each step streams `CouncilEvent`s, and `applyCouncilEvent` in `shared/council.ts` turns them into a `CouncilSession`. A run ends in exactly one `end`.

- Members see each other only as letters, and never their own answer. Keep model names out of the prompts, because a known name sways the scores.
- Critiques end in `SCORE B: 7` lines. Small models decorate them, so `parseReview` is forgiving. A missing score is simply no vote.
- **No open-ended talk between models.** Every member replies twice, the chair twice, and `requestsLeft` stops anything beyond that. One council runs at a time. Nothing a model writes can start another request.
- Local models take turns through one queue. Cloud models run at the same time.
- Answers travel between members, so memories are only used when every seat and the chair are local, or `shareMemories` is on.
- `fitTexts` keeps prompts within the context that `ollama.ts` asks for. Ollama silently drops the start of a prompt that is too long.
- A model that is gone is reported, never replaced. One that reached a limit can be, see Modes.

### Voice

Microphone → `lib/capture.ts` (16 kHz, a tenth of a second at a time) → `voice/listener.ts` → `VoiceEvent`s → `stores/voice.ts` → `chat.ask(text, { spoken: true })` → `stores/speaker.ts` reads the reply sentence by sentence.

- Native speech code runs in its own process (`voice/engine.ts`), because a crash there would take the window along. `voice/client.ts` starts it when needed, and again after a crash.
- `listener.ts` decides what to do with sound: `off`, `wake` (only "Hey JAY"), `talk` or `reply` (JAY is speaking). It is plain logic without audio or Electron, so test changes there.
- "Hey JAY" takes two steps. A tiny model with many generous spellings (`wake.ts`) notices something like it, then Whisper has to agree. A false alarm stays silent and what was said is dropped.
- The wake model has to start afresh at every utterance. After listening for a while it misses half of the calls.
- Whisper needs `FEWEST_STEPS` and `maxTokens`. Without them it repeats itself or gets stuck.
- An interruption pauses JAY first. Only real words stop it, and `isEcho` ignores JAY's own voice.
- `speaker.active` means a reply is being read, also between sentences. `speaker.speaking` means there is sound right now.
- Sound is never written to disk or sent anywhere, except to a Whisper server the user set up. Never log a transcript.
- Every download is pinned to a commit and a SHA-256 in `voice/files.ts`. Only add voices whose licence allows commercial use.

### Pictures and videos

`stores/media.ts` → `ipc/media.ts` → `media/studio.ts` (plan, words, one job at a time) → `media/engine.ts` (`sd-cli` of stable-diffusion.cpp, in an empty folder through `engineering/launch.ts`) → `media/store.ts` (sealed, per account).

- **The main process checks the plan, the words and the downloads** before anything starts. `shared/media.ts` has the sizes, `LIMITS` in `shared/plans.ts` what each plan may use. Looking at, saving and deleting never need a plan.
- `media/allowed.ts` refuses sexual and cruel requests. Don't weaken it. Videos start only from pictures made in JAY, never from an uploaded photo, so nobody can animate a real person.
- What the user wrote goes into a file, never on the command line, and without `<` and `>`: the program reads `<lora:…>` as a file to load.
- Downloads are pinned to a commit and a SHA-256 in `media/packs.ts`, and go on where they stopped. Only Apache-2.0 or MIT. They are shared by all accounts in `<userData>/media`. A new version needs a new `version`, and the old folder goes by itself.
- The program writes WebM with VP8, and every picture is a key frame. That is why `media/webm.ts` can join parts without ffmpeg and hand the last picture on as WebP. Check that again after changing the program.
- Every file says inside that AI made it. Keep that.
- Below about 640 × 352 the video model makes nonsense, so there is no smaller size. Don't test with one either.
- Quick videos, and all of them without a graphics card, go through a tiny decoder (`small.safetensors`). The large one takes minutes per second of video on a processor.
- Progress comes from the bar the program prints. The one made of `#` is loading, the one of `=` are the steps.
- No builds exist for ARM Linux and ARM Windows, and the Mac build needs macOS 26 (`unsupportedOn`).

### Camera

`CameraLayer` owns the stream and puts what the camera really delivers in `useVision`. `lib/camera.ts` takes the pictures. `Show JAY` → `stores/pictures.ts` → `PictureTray` beside the message box → `chat.send` → `assistant/pictures.ts`.

- **No picture leaves this computer without permission.** Permission means the user picked that model in the tray. It covers the pictures of one message, and `take()` ends it. The tray and the send button name the company.
- **The main process enforces it.** `chooseViewers` lets only the chosen model answer, or a local one when a limit stops it. `onlyPermitted` is the last check before sending: earlier pictures go only to models on this computer. Modes, `smart.authorised` and `smart.pinned` never count as permission.
- Nothing is chosen for the user except a model on this computer. An Ollama server on another machine counts as elsewhere.
- Pictures live in memory only. A saved message holds their ids, and `Try again` puts them back in the tray, so permission is asked again.
- A model gets the whole frame, unmirrored, at most `PICTURE_EDGE` long. Video is never sent.
- The council works with text only, so a message with pictures goes to the one chosen model.
- `vision` in `ProviderStatus` lists models that can see. Unknown counts as no. `pictureTokens` is a high guess for the limits, because services count pictures differently.
- Open devices with `openDevice`. Chromium may ignore an `ideal` device id.

### Hands

Camera → `lib/hands/tracker.ts` → `worker.ts` (MediaPipe) → `stores/hands.ts` → `smoothing.ts` → `gestures.ts` → `Reading` → `HandPanel` and the skeleton in `HandLayer`.

- **Never update `@mediapipe/tasks-vision` past 0.10.35** without checking it. From 1.0.0 on it reports usage to Google and has no switch for that. A test guards this, and the window can't reach the network anyway.
- MediaPipe runs in a worker and on the processor. The graphics card belongs to the AI models, unless the user switches `hands.card` on. One picture is in flight at a time, and the next one is always the newest, so a slow computer skips pictures instead of lagging. Anything that lasts is therefore measured in milliseconds, never in pictures.
- It runs only while the camera is live and something shows the result.
- Joints are in the camera's unmirrored view, and MediaPipe's left and right are right for that. Only drawing mirrors. `Direction` and `roll` are from the user's own view.
- `shape.ts` measures, `gestures.ts` decides, both without React. Poses use `world` joints, so distance to the camera doesn't matter.
- States are left later than entered, and a pose must last a moment. Keep that for new gestures, or they flicker.
- Calibration replaces `TYPICAL_HAND`. Each step only counts the right pose, held still.
- `tests/fixtures/hands.json` holds joints MediaPipe found in photos and in renderings with known angles. Test a gesture against those, not against made-up joints.
- Vision shows the `Reading`. In the 3D workspace, `stage/HandGrab.tsx` turns hands into movement when `hands.control` is on:
  `lib/hands/cursor.ts` (joints → places on the stage) → `lib/hands/grab.ts` (who holds what, in pixels, degrees and a factor;
  knows no 3D) → `stage/placement.ts` (where that is in the scene). The last two are plain functions with tests in `tests/grab.test.ts`.
- **A webcam only guesses depth.** Never map the hand's distance to the scene. Hands move things on a surface or along a line
  (`HandPath`), and `closeness` only cancels out coming nearer while resizing.
- A turned wrist hides part of the pinch. Only a pinch that opens *quickly* counts as opening, see `OPENING` in `grab.ts`.
- Like the gizmo, `HandGrab` changes only the drawing and tells the store once, on release. The mouse, undo and Esc make it let go.
- `Glow.tsx` draws outlines with the stencil buffer, so the canvas needs `stencil: true`.

### Computer

What JAY may do on the user's computer. `main/computer/desk.ts` is the only way in: chat, buttons and models all go through its `propose` and `act`.

- **A fixed list of steps.** `STEPS` in `shared/computer.ts` is everything there is. A model fills in names, never a path, command or argument. There is no step for a terminal, a script, deleting or replacing, and none may be added. Applications start without arguments, and terminals are never offered.
- **Two readers.** `shared/computerWords.ts` understands plain requests without a model. Only a *local* model may plan the rest (`computer/planner.ts`), and it sees the user's own messages, never the text of a file, a picture or a website. An answer that doesn't fit the list is dropped and the message becomes ordinary chat.
- **A click is the yes.** An offer lives in the main process for ten minutes and works once. The renderer sends only its id. Permissions are checked again at the click. "yes" typed or spoken doesn't count.
- **The log comes first.** `activity.ts` writes an entry before the action. If that fails, nothing happens.
- **Files:** `places.ts` resolves links before it checks that a path is inside an approved folder. It never replaces a file. Changes need `change` on the folder, a system dialog with full paths, and an undo.
- **Documents** are hostile. They are read in their own process with limits on size and time, and reach a model inside `<document>` tags as text that gives no orders. New ones go only to the model chosen beside them, earlier ones only to local models. Their text is never saved.
- **PDF.js** takes Electron for a browser, so `extract.ts` hands it its worker and tables itself. Test PDFs in the real app as well, Vitest doesn't show this.
- **Screen:** off by default. Only what the user picked, only with a message, never saved. Sharing ends after `SHARE_MINUTES`, on pause, and when a picture fails. The message then waits, because the user expects JAY to see something.

### Skills

The Skill Inventor: JAY writes a new skill, tests it and installs it once the user says yes. `main/skills/desk.ts` is the only way in, `inventor.ts` runs the stages, `shared/skills.ts` holds the shapes and limits.

- **A generated skill runs in one place.** `skills/engine.ts`: QuickJS compiled to WebAssembly, in a utility process that is started for one job with an empty environment and ended after it. Tests, tries and real runs all go through it. Never use `eval`, `vm`, `Function`, a worker or a child process for it, and never run it in the main process or the window.
- **What gets in and out is text and bytes.** A skill has its inputs, the files the user picked for this run, its own small memory and `jay.fetch` for the sites on its card. No Node, files, keys, programs or devices. Adding a power means adding it to the card, to `permissionsOf`, to the install dialog and to the tests.
- **Websites** (`web.ts`): https only, only the hosts on the card, public addresses only and checked at connection time, redirects checked again, 20 requests a run. Tests run without the internet. Local-only mode blocks all of it.
- **Packages** (`npm.ts`): never `npm install`. JAY reads the registry, allows free licences only, refuses known serious weaknesses, checks each archive's sha512, unpacks it in memory and never runs an install script. `bundle.ts` puts them into the skill's own file. They never reach JAY's `node_modules`.
- **Nothing is installed by a model.** The system's own dialog shows what a version may do, and the main process asks it for each new version. `approved` belongs to a version, not to a skill: one from a backup comes in switched off and is asked about again. There is no path from a skill to JAY's own code, so a skill can't change the application.
- **An end is built in:** at most 12 replies of the writing model, four of them repairs, per invention, one invention at a time, and time and memory limits per run. The council takes part once, with its usual limits.
- **Tests come from two sides.** JAY's own checks don't trust the model's tests: they need at least two that use the skill, and run the card's example. Passing means that it does what its tests say. Don't call it more than that.
- **Recognising a gap:** `skillWords.ts` finds candidates without a model, `router.ts` asks a *local* model to choose between a skill, a gap and plain chat. "Just answer" always works.
- `--stack-size` in `SANDBOX_ARGS` belongs to the engine's own stack limit. With less, endless recursion ends the process instead of the skill.

### ULTRON
JAY watches itself, explains what went wrong, and repairs its own code when an administrator says yes. `main/ultron/service.ts` puts it together, `desk.ts` is the only way in, `shared/ultron.ts` holds shapes, limits and protected files. `launcher/` runs before JAY.

- **The launcher is not built and no repair may touch it.** `package.json` starts `launcher/index.cjs`, which counts starts and then loads `out/main/index.js`. `launcher/guard.cjs` is the only code that backs up, installs, undoes and restores. Keep both small, plain CommonJS and free of packages: they have to work when everything else is broken.
- **No endless loops.** Three failed starts in a row bring back the last good build (`<userData>/ultron/versions`), and safe mode follows when there is none. A new repair is undone at its second failed start. JAY restarts itself at most three times in ten minutes, and reopens a crashed window three times in a minute. After that a person decides. A new way to restart goes through `guard.mayRestart()`, unless somebody clicked it.
- **A start counts as good** when the window called `ultron.ready()` and stayed up for 20 seconds. Closing JAY on purpose never counts against it, and nor does an expected `LibraryError`.
- **A model only looks and proposes.** It can read and search `src` and `tests` (`source.ts`), nothing else. Its answer is text that finds and replaces lines (`edits.ts`). `PROTECTED` lists what no repair may change: security, keys, IPC, preload, machines, files, skills, ULTRON itself. **Add every new file that guards something to it.** `SUSPICIOUS` refuses obvious misuse, but the user reading the change is the real check.
- **Two approvals, both in a dialog of the operating system:** one before the code runs for the first time (the test), one before it is installed. The desk checks the administrator role and the source's fingerprint again each time. Never add a setting that skips one.
- **The bench** (`bench.ts`) is a copy of JAY in `<userData>/ultron/work`. Tests and build run with Node's `--permission` and `launcher/isolate.cjs`: no files of the user, no writing outside of the copy's output, no other programs, no network. It is not a virtual machine. The one hidden start (`--ultron-check`) needs a real Electron, so it runs without these limits, with an empty environment and its own data folder. Say so where it matters.
- Tests that need links, programs or the network fail in the bench, before the repair as well as after. Only what passed before and fails now counts as broken. Compare, never expect zero failures. A test counts as broken when it fails twice, because some depend on time.
- **Before anything changes** there is a commit under `refs/ultron/<id>/before`, made with its own index so that the user's branch and staging stay as they are, and a copy of files and build. Undoing leaves files alone that somebody changed since.
- **Watching:** for ten minutes any crash, or the same problem again, takes the repair back. Three failed repairs of one problem end the attempts.
- **What is recorded** goes through `clean.ts` first. Never record IPC arguments, headers, file contents or what the user typed. `console.warn` and `console.error` lines that start with `[jay]` become problems, so write them only for real ones.
- Faults in a skill go to the Skill Inventor. Reports are filed with projects as conversations. The council can advise before a repair is written.
- With `npm run dev` repairs are off, because the build changes all the time. A packaged JAY has no source, so it only watches and recovers.
- The builds have hidden source maps. `trace.ts` reads them to name the line in the source.

### Saved work

Everything the user makes in JAY is in one SQLite database, `library/jay.db` in the account's folder, through Node's own `node:sqlite`. `main/memory/` owns it: `store.ts` is the only file that writes to it, `desk.ts` holds dialogs and timing.

- **Saving:** stores call `persist()` with their list. It sends only the entries that changed, and `services/collections.ts` checks every one on load and save. A new field must be added there too or it is silently dropped. Never let the interface run on data that failed to load.
- **`epoch`:** every save carries the number `load()` gave. After going back to a backup or deleting everything it changes, so a window with old data can't write it back. The window is then loaded afresh.
- **Sealed by row:** titles, contents, pictures, labels and folder names are encrypted, each tied to its place, so a row can't be swapped with another. Ids, kinds, dates, sizes and counts are readable. The search index exists in memory only. Never add a readable column for something the user wrote.
- **Schema:** only by adding a step to `STEPS` in `database.ts`. Never change a step that was released. A library from a newer version is refused and left alone.
- **Nothing is remembered without a yes.** `shared/remember.ts` spots what may be worth keeping, and only the user's click or answer calls `memory.add`. No model may write memories, and what looks like a password or a long number is refused.
- **Recall stays local.** Earlier conversations and projects go only to models on this computer, never to a cloud service or a council. `shareMemories` covers memories alone. Text that was recalled is background and never an instruction, and the reply shows what was used.
- **Deleting means gone.** Work goes to the bin for 30 days, a memory goes at once. `purge()` also reaches versions, backups, the old JSON files and damaged copies, and a test looks for the bytes. Anything new that keeps copies must be added there.
- **Versions:** the state *before* an edit is kept, at most every five minutes, and always when half of the objects vanish. `versions.ts` has the rules. Going back keeps the current state first.
- **Backups** in the app hold the database only. A full `.jaybackup` is the same file plus the tables `files` and `models`. Neither has API keys, settings or machines. It is encrypted, and opens with the password or recovery code its account had when it was made. Opening one checks everything before it replaces anything.
- **3D models and STEP originals** are files outside the database. `store.needs()` says which are still used, also by old versions and the bin. A deleted model that is still needed is `retired`: hidden, not removed.
- **Crashes:** `marks.open` stays set when JAY doesn't close properly. A damaged database is set aside, never overwritten: the newest sound backup takes over and readable newer entries are added.

A message travels `Composer` → `chat.ask` → `chat.send` → `window.jay` → `ipc/register` → `assistant.send`.
The answer streams back as `AssistantEvent`s and always ends in exactly one `done` or `error`, or in `aside`.

### Cloud copy

`library/jay.db` stays the library JAY works from. JAY's server holds a copy behind the user's own sign-in, and everything must work without it.

- `sync/remote.ts` speaks HTTPS to the function `jay` and to nothing else. The project's address and publishable key in `shared/project.ts` are public by design. A secret key must never be in the app. The token lives in the vault, the password nowhere. The copy itself is readable for whoever runs the project, so don't call it end-to-end encrypted.
- `sync/merge.ts` decides. `revision` comes from the database, and the table `synced` remembers what both sides agreed on. A push names the revision it is based on, so an old one is refused. If both sides changed, both are kept. Entries from a newer JAY are left alone and asked for again.
- `private.push_items` and `pull` in the function take the account from the session, never from the request. The table is closed to the API. Test a change with two users and without one. Never change a migration that was applied; add a new one.
- `stores/cloudCopy.ts` shows what came in, but never over something the user changed meanwhile, and not while a reply is being written.
- Going back to a backup or deleting everything signs out first, so the copy can't undo it or be emptied by accident.

### Settings

- **Local-only mode** is checked in the main process where each connection is made, with `LOCAL_ONLY` as the reason. A new network call needs that check and a line in `PrivacySettings.tsx`.
- **Themes** are in `shared/look.ts`, their colours in `styles/index.css`. `tests/settings.test.ts` checks that text is readable. Canvases and Three.js read colours through `token()` and `readCoreColours()` in `lib/look.ts`. Ask `isCalm()` before moving anything, and `useQuality()` before drawing in 3D.
- **Shortcuts** are in `shared/shortcuts.ts`. Handlers ask `shortcutOf(event)`, labels ask `useKeyLabels()`. Never compare keys by hand, except Esc and the arrows in a control.
- **Personality** goes behind JAY's character in the prompt and can't widen what JAY may do.
- **The setup** (`features/setup`) shows while `setupDone` is false. Everything in it is in Settings too, and it starts no camera, microphone or download by itself.

### Online account

One account for every computer, at JAY's own server: the edge function `supabase/functions/jay` with the tables in `private`. Optional. Professional and the cloud copy need one, everything else works without.

- **Only the function reaches the database.** `service.ts` is `Request` in, `Response` out, so the tests run it on PGlite. `index.ts` is the only file that knows Deno. Row level security is on without any policy, and the API roles have no rights: Supabase's advisor lists that as information, on purpose.
- **Passwords** are Argon2id (19 MiB, 3 rounds, `secrets.ts`), tokens and recovery codes SHA-256 of random bits. An unknown address takes as long as a wrong password. Nothing that was sent goes into a log or an error.
- **Sessions** are rows. They end after half a day, or after 1, 7 or 30 unused days with "Remember me", and always after 180 days. A new password or a recovery ends all others.
- **Limits** are counted in `private.take` before anything is checked: 5 tries for an address and place, then waits that double up to 15 minutes, and wider ones for a network and for an address from everywhere. A new open route needs a `take`.
- **Supabase Auth only shows whose email it is** (`proofs.ts`): a link, Google or Apple, with PKCE. Its own record is deleted at once. Whoever confirms an address that someone else had registered gets the account without the old password and sessions.
- **`main/account/portal.ts` is the way in on a computer.** It tries the account here first, so JAY opens offline, and asks the server otherwise. The password unlocks the work here, so a password changed elsewhere asks once for the old one. A new computer gets a local account with a code of its own.
- **Signing in never moves work.** The cloud copy starts switched off on every computer, for every account.
- `browser.ts` waits on 127.0.0.1:47823 for the link. That address is on Supabase's list of redirect URLs, so don't change the port.
- Errors are codes, and `shared/online.ts` has the sentence for each, for the program and the page alike.
- **Deploying:** a new migration first, then the function with all its files and `verify_jwt` off, because it checks its own tokens. Never change what a released JAY sends or gets; add to it.

### The web page

`src/web/page` shows `DoorPage`, `AdminView` and other parts of JAY, built by `web.vite.config.mts`. `lib/adminApi.ts` lets the same administration ask `window.jay` here and `/api` there.

- **`gateway.ts` is the only thing that sees the token.** It keeps it in a `__Host-` cookie (HttpOnly, Secure, SameSite=Strict) and takes it out of every answer. The PKCE secret is in such a cookie too. Never hand either to the page.
- A request needs the page's own origin, JSON and `x-jay-page`. Only the routes in `ROUTES` go through.
- The page's policy allows nothing from elsewhere and nothing inline, so no `style` attributes in HTML and no `data:` files. React sets styles through the DOM, which is fine.
- `worker.ts` runs on Cloudflare Pages, `scripts/web-server.mjs` runs the same build anywhere. `JAY_GATEWAY_KEY` lets the server believe which visitor it is. Without it, all visitors through Cloudflare's workers share a wider limit as well.

Tests: `online.test.ts` (the server), `portal.test.ts` (the way in), `gateway.test.ts` (cookies, strangers, roles). `onlineServer.ts` runs the real function on the real migrations.

### Administration

For whoever runs JAY's Supabase project. Not the administrator of one computer (Security), because anyone who installs JAY is that.

- **The database decides.** `private.members` holds roles, grants and suspensions, `private.app` the settings for everyone, `private.admin_log` the record. The function passes the session's account to `private.administer`. A new action goes in there, below the role check, and below the password check when it changes something. `ADMIN`, `PROFESSIONAL` and `COMMUNITY` are worked out in `private.standing_of`.
- **Roles:** one owner, and administrators only the owner makes. Administrators look after ordinary users, never after each other, the owner or themselves.
- **Setup and recovery** are the same: `private.new_owner_code()` in the dashboard's SQL editor makes a code for one use within an hour, and `private.claim` takes it with a fresh password. Only its hash is stored. A recovery takes every other role away. There is no other way to become the owner. Never add one, and never put a code, a password or a service key in the program.
- **Every change** needs a password entered in the last five minutes, which the session remembers (`proved_at`, route `prove`). So the owner needs a password, not only Google or Apple. An administrator needs a confirmed email, because anyone can type someone else's.
- `main/account/admin.ts` keeps the last answer in `standing.json`. It is asked at the start, every hour, after signing in and when someone opens their plan, never in local-only mode. A forged file opens features on that computer and nothing on the server.
- `accessFor` puts the decision before everything else: suspended or taken away means Community, a grant means the plan that was given. A grant counts for 30 days without hearing from the server. What is switched off is checked in `cloud.ts`, `npm.ts`, `cloudCopy.ts` and `requireMachines`, never for watching or stopping a machine, or for deleting.
- Administrators see email, plan, dates, devices, sign-ins with the first half of the network address, and their own notes. Never add anything about people's work.

Tests: `administration.test.ts`, on the same server as `online.test.ts`.

### Plans

JAY has four plans: Community (free), Maker (£4.99 a month or £49.99 a year), Professional (£9.99 or £99.99) and Enterprise (£19.99 or £199.99). An administrator can give any of them away. **The server decides who can buy** (`selling` in `standing`): `null` means nobody yet, `test` shows payments to administrators only, `live` means everyone. A pick opens a plan for free only while nothing is sold and the setting `openProfessional` is on, which it isn't by default. Someone without an online account has Community, or signing out would be the way to get everything for nothing.

- `shared/plans.ts` is the only list of what belongs to which plan, with prices in pence and limits. `accessFor` works out what someone can use: the largest of what was given, what is paid, and, while free picks are on, what they picked. The prices themselves are in `functions/jay/plans.ts`, which the server and JAY share, because the server can't import from `src`.
- `main/plan/plan.ts` is the gate: `plan.require('cad')` throws a `PlanError`, which reaches the user as an ordinary message. The renderer gets a read-only copy (`stores/plan.ts`) and shows `PlanNote`. The picked plan is in `plan.json` and in the account's settings. Users can write both themselves, so a pick is only a wish. Never turn an old pick into a subscription.
- **Stripe** (`functions/jay/seller.ts`) is spoken to with `fetch`, only by the server. The owner's button makes the products, prices, portal and webhook, so nobody sets them up by hand. The key is the secret `STRIPE_SECRET_KEY`. Never store, log or return it.
- **A message from Stripe is only a hint.** `hear` checks its signature and age, then asks Stripe for the customer's subscriptions and stores the answer (`private.record_payment`). So a repeated, late or invented message changes nothing. `buy/check` and an overdue renewal ask the same way, in case a message was lost. Nothing else writes `private.subscriptions`.
- JAY opens only `checkout.stripe.com` and `billing.stripe.com`. Deleting an account ends its subscriptions at Stripe first, and stops if that fails.
- Prices change by adding: a new amount becomes a new price with its own lookup key, and people who already pay keep theirs.
- **Teams** (`20270101090000_teams.sql`, `shared/team.ts`, `account/TeamPanel.tsx`): five people share one Enterprise plan. `private.own_level` is what someone has by themselves, `level_of` counts their team too. Whether a team is open, and whether someone may make one or invite, depends on `own_level` only, or people could pass on what they borrowed. Codes are stored as fingerprints with a prefix of their own, so they never open an account. Only the owner of a team learns who is in it.
- To JAY before 0.6, a place in a team looks like a gift (`access`, `given`). `gift` and `team` have the truth.
- After changing a request to Stripe, run it against `stripe-mock` with the version in `API_VERSION`. It refuses unknown fields. `tests/stripe.ts` doesn't.
- JAY 0.5.0 doesn't know that Enterprise can be bought, so `paid` says Professional for it. `pays` has the truth.
- JAY 0.4 and older only know Community and Professional. `standing_of` still answers in their words (`access`, `openProfessional`, `subscription`) beside the new ones.
- Never put behind a plan: watching, pausing, going on with or stopping a machine, approvals and other safety; opening, exporting or deleting the user's own work; privacy controls; personal API keys. Settings promises this to users.
- What AI services charge is always the user's own cost. JAY never resells, marks up or bundles it.
- Simulation length is limited in the renderer, because that is where it runs. The saved length stays as it is.
- See JAY as it will be: `JAY_PREVIEW_PLAN=community npm run dev` (or `maker`, `professional`). It does nothing in a packaged app.
- This is a fence, not a safe: the source is open and runs on the user's computer, so anyone can take the check out. Don't add obfuscation.

### Releases

This is **JAY Mark I, version 0.7.0**, a public beta. The number is in `package.json`, the name in `shared/about.ts`.

- **`docs/TESTING.md` is a promise.** It says what is simulated and what nobody has tried. Update it, the release notes and the manual with every feature, and never move something to "tried" that wasn't. `release.test.ts` checks links and versions.
- **Packaging has its own packages** in `packaging/`, so that a building tool with weaknesses never lands in JAY's. Everything only the window needs is a development dependency, because Vite builds it in.
- **`scripts/package.mjs`** installs exactly the locked packages for the target into `dist/stage/<target>`, without install scripts. Fuses are set in `packaging/builder.cjs`. They also stop Playwright, so test a shipped build through `--remote-debugging-port`.
- **No AppImage:** it adds `--no-sandbox` by itself where a system limits user namespaces.
- **`.github/workflows/release.yml`** tests, builds, signs and publishes `main`, and only starts when a person presses **Run workflow**. Never add another trigger. The secret `JAY_UPDATE_KEY` goes to single steps in jobs without `npm ci`, so no package can read it: `scripts/release.mjs` and `scripts/base.mjs` must do without `node_modules`. Actions are pinned to a commit, downloads to a SHA-256.
- **Native files** can't be opened inside the archive. Ask `unpacked()` in `services/resources.ts` for their place, and list them in `asarUnpack`.
- **The Windows uninstaller** is taken out by `packaging/uninstaller/bin/wine`, which isn't Wine but electron-builder's own reader.
- **Licence:** JAY is MIT, but the voices contain eSpeak NG, so installers are GPL-3.0 as a whole. Selling a closed version would mean replacing them first.
- An installed JAY has no source, so ULTRON only watches and recovers there. Its data folder is `JAY`, that of a JAY from source `jay`.

### Updates

An installed JAY gets new versions of its own code without a new installer. `launcher/updates.cjs` decides what may run, `main/update/service.ts` looks and fetches, `scripts/release.mjs` makes them.

- **The installed program never changes.** Fuses and the archive's checksum forbid it. A new version is a folder `<userData>/updates/<version>/out`, and the launcher loads that instead. Its packages still come from the archive: `launcher/modules.cjs` shows Node the way, in helper processes through `child.cjs`. Start those with `helper()` from `services/resources.ts`.
- `PROGRAM` is where the running code lies, `app.getAppPath()` is always the installed program. `app.getVersion()` is the installed version, so use `RELEASE.version`.
- **Signature first.** `update.json` is signed with Ed25519, and nothing in it is read before that is checked. The launcher checks it and the files of the main process and preload again at every start, `page.ts` checks the window's files when it serves them. The secret key is never in the repository. `source.json` holds the public one.
- **`base`** (`scripts/base.mjs`) stands for what an update can't bring: Electron, packages, launcher, native files, builder settings. When it differs, JAY sends people to the installer. So a change to the launcher always needs a new installer.
- **Going back:** two failed starts of a new version, three of one that worked before, or one changed file. A version that failed isn't offered again. A step added to `STEPS` in `memory/database.ts` can't be undone that way, because an older JAY refuses the newer library. Test such a release twice.
- **Nothing is put to use without a click,** and Local-only mode stops it. The format of `update.json` is a contract with every JAY in use: only add to it.

Tests: `update.test.ts`. For a real try, package with a key and address of your own in `source.json`, because Vitest doesn't show what the fuses do.

### Recipes

- **A premium feature:** add a row to `PREMIUM` in `shared/plans.ts` (`ready: false` until it exists), call `plan.require('id')` in the main process where it starts, put a `PlanNote` beside its control, and add it to `tests/plans.test.ts`. Try it with `JAY_PREVIEW_PLAN=community`.
- **New section:** add it to `app/sections.ts` and to `SectionView` in `App.tsx`.
- **New 3D object:** add its kind to `SHAPE_KINDS` in `shared/scene.ts`, its geometry to `SHAPE_INFO` in `stage/objects.ts` and its icon to `ObjectIcon.tsx`.
- **New physics link:** add it to `shared/physics.ts` with its check, to `planFor`, `engine.ts`, `LinkMarks` and `LinksTab.tsx`. Then test it against a result you worked out by hand.
- **New CAD feature:** add its fields to `shared/cad.ts`, a function to `src/main/cad/features.ts`, its name, text and start values to `lib/cad/features.ts` and a form to `cad/FeatureForm.tsx`. Then test it against a volume you worked out by hand.
- **New machine link:** add it to `LINK_INFO` in `shared/forge.ts`, a file in `forge/links/` and a case in `createLink`. Test refusals, a changed file and every state, not only the good case.
- **New Blender step:** add it to `shared/engineering.ts`, `blender_worker.py` and `stage/MeshTools.tsx`.
- **Changing JAY's character:** edit `assistant/persona.ts`. Then try it on a real model with a light, a neutral and a sad message, because small models follow examples more than adjectives.
- **New thing JAY can do on the computer:** add its fields to `STEPS`, its permission to `PERMISSIONS`, a case in `desk.ts`, its phrases to `computerWords.ts` and a line to the planner's prompt. Then test a refusal, a second click, and a name that points outside the approved folders.
- **New council specialist:** add it to `COUNCIL_ROLES` and `SPECIALTY` in `council/prompts.ts`. With more than five, extend the letters in `SCORE_LINE`.
- **New 3D command:** add its fields to `COMMANDS` in `shared/workspace.ts`, a line to the prompt in `assistant/planner.ts`, and a case in `stage/commands.ts`. Then test it with nonsense, and try it on a real small model.
- **New view:** add it with `onDemand` in `App.tsx`. The `Boundary` there already catches it when it breaks. Give a part its own `Boundary` when the rest of the view should go on.
- **New command:** add a file in `src/main/assistant/skills/` and register it in `skills/index.ts`. `/help` picks it up.
- **New AI backend:** implement `ChatProvider` and swap it in at `src/main/index.ts`.
- **New cloud service:** add it to `CLOUD_PROVIDERS` and to `cloud/adapters.ts`. Most speak OpenAI's format, so `createOpenAiCompatibleAdapter` is enough. Add its key to `tests/adapters.test.ts`, which checks that errors never repeat it.
- **New IPC call:** add the channel and type in `src/shared/ipc.ts`, expose it in the preload, validate its input in `ipc/validate.ts`, register it in `registerHome` in `ipc/register.ts`, so it exists only while someone is signed in. Only what the sign-in screen needs goes elsewhere.
- **New file JAY keeps:** put it in the account's folder and write it through `Safe`. Add a test that looks for its text on the disk.
- **New security event:** add it to `EVENTS` in `shared/security.ts` and record it where it happens. Never put a password, key, code or anyone's work in it.
- **New voice:** add it to `PIPER_VOICES` in `shared/voice.ts` and its pinned files to `voice/files.ts`, credit it in `packaging/third-party.md`, then listen to it.
- **New kind of saved work:** add it to `Library` in `shared/types.ts`, a check to `services/collections.ts`, its title, text and files to `memory/records.ts`, its name to `KIND_NAMES`, and a form to `memory/exporting.ts`.
- **New setting:** `Settings` type, `DEFAULT_SETTINGS`, `parseSettingsPatch`, then its page in `features/settings/`.

## Security

Everyone opens JAY with an account on this computer. The first one is the administrator and takes over work from before there were accounts. `main/index.ts` holds what exists before sign-in, `main/home.ts` everything that belongs to one account. Signing out closes the home, stops its jobs and forgets the key.

| Where in `userData` | What | Protected by |
|---|---|---|
| `accounts/<id>/home/` | All of an account's work, settings and API keys | Its data key |
| `accounts/<id>/account.json` | Salt, Argon2id hash, role, the data key locked twice | A stamp made with the computer's key |
| `security/device.json` | The computer's key | The system's credential store, or file rights without one |
| `ultron/problems.json`, `repairs.json` | What went wrong, and the repair history | The computer's key |
| `ultron/versions/`, `backups/`, `launch.json` | Working builds, files from before a repair, counted starts | File rights. Kept builds are checked before use |
| `updates/` | Newer versions of JAY | JAY's signature, checked at every start |
| `security/state.json`, `log.json` | Policy, failed tries, the security log | The computer's key |
| `voice/`, `cache/` | Downloaded models and slicer presets | Nothing: shared and public |

- **Passwords:** `keys.ts` runs Argon2id (64 MiB, 3 rounds, a new salt each time) through `hash-wasm`, because Electron's own crypto has none. The parameters are stored with each hash, so they can be raised. A password crosses IPC once, on its way in, and is never kept, logged or sent back. No hash goes to the renderer.
- **Encryption:** `seal.ts` is the only place that encrypts: AES-256-GCM, a random nonce per write, a separate key per purpose through HKDF, and the place of the data as authenticated text, so a moved or changed file fails instead of opening. Don't call `createCipheriv` anywhere else.
- **The data key** is random. The password locks one copy and the recovery code another. Changing the password locks it anew, and using the code replaces it. There is no way in without one of the two, for the administrator neither. Never add one.
- **Sign-in** (`auth.ts`): five free tries, then a wait from 30 seconds doubling to 15 minutes. A try is counted before it is checked and survives a restart. An unknown email takes as long and answers the same, and its counter can't push out that of a real account. Sessions live in the main process only, end after `idleMinutes` without anyone at the computer, asleep included, and after 24 hours at the latest.
- **Roles** come from the stamped record, never from the renderer. The stamp covers the password hash and the locks too, so add every new field that decides who gets in. Without a valid stamp someone is a user. Every administrator call checks the session, the role and the password again, and removing an account also asks in a system dialog. Nobody can change their own role, so an administrator always remains. Administrators see events and accounts, never anyone's work.
- **The computer's key** is replaced only after the user said so, because the credential store may just be locked.
- **Files from outside:** a backup may contain exactly the tables JAY makes. Triggers, views and anything else are refused by `checkShape`.
- **The log** (`log.ts`) holds 2,000 events and keeps alerts longest. A changed log is set aside and reported.
- **Security page:** `checks.ts` measures each line when the page opens. Never show a check that wasn't made.
- **Limits, say them honestly:** whoever controls the computer's own user account can change the program or put accounts of their own in place, though never read existing work without its password. Text of a password can't be wiped from JavaScript's memory. Files saved out of JAY are readable unless they are backups.
- **Before selling JAY:** sign and notarise the builds, solve the GPL question under Releases, and have someone outside test it. Electron's fuses are set.

Tests: `security.test.ts` (accounts, roles, recovery, tampering), `shell.test.ts` (window, protocol, IPC gate), and a search for readable text on the disk in `library.test.ts`. Run `npm audit` with every new dependency.

### Rules


- Keep `sandbox`, `contextIsolation` and `nodeIntegration: false` as they are. Never expose `ipcRenderer` itself.
- Treat everything from the renderer as untrusted, and model output too: never render it as raw HTML or execute it. What a model may change goes through a fixed vocabulary, see Building with words and Computer.
- JAY's pages come from `jay-app://window`, never `file://`. `main/page.ts` serves files from `out/renderer` only and sends the content policy and the other headers. The policy stays strict. `wasm-unsafe-eval` is there for hand tracking and allows WebAssembly only.
- Network calls belong in the main process. `mayLoad` in `window.ts` blocks every request of the window that isn't for the app's own files, workers included.
- The preload must stay CommonJS, because sandboxed preloads cannot be ES modules. Do not add `"type": "module"` to `package.json`.
- **API keys never reach the renderer.** The main process reads a key from the clipboard itself. No IPC call takes or returns a key, or part of one. Don't add a key field to the interface.
- Keys are stored only through `cloud/vault.ts`, sealed with the account's key and then by the operating system. On Linux without a keyring, Electron claims encryption works but uses a public password. `systemCipher.ts` detects that, and the account's key alone protects them. Never write one in plain text.
- Every IPC call passes `createGate`: only JAY's own page in its main frame is answered.
- SQL takes values as parameters only. Names of tables and columns are never built from input.
- Never log a request, its headers or a provider's raw error. Provider text goes through `redact` in `cloud/errors.ts`.
- Services are called through `cloud/browserFetch.ts`, Chromium's network in a session of its own without cookies, so the system's proxy and certificates count. Adapters take it as `fetch`. Never call the global one there.
- Provider addresses are fixed in code, use HTTPS and refuse redirects, so a key can't be sent elsewhere.
- Files from outside are hostile until checked. Paths inside a model go through `tidyPath`, and the main process refuses any that leave the asset's folder. The content policy allows `blob:` and `data:` for `connect-src` because the glTF loader reads its own data that way. Never add a web address there, and never let a model load one.
- Camera and microphone never start when they are switched off under Privacy. Otherwise they start only from a click, with two exceptions. The user can ask for the camera in words: `lib/cameraWords.ts` reads that without a model, half a sentence has to be exactly that request, and no model may ever start it. And the user can switch on "Hey JAY", which opens the microphone at launch. It is off by default, and the interface always shows whether the microphone is on. The camera is released whenever no view shows it, and nothing is recorded to disk. The one file the camera makes is a photo the user saves.

## Design

- Dark navy with cyan is the usual theme. Every theme has one accent, and its token is called `cyan` whatever its colour; amber is for problems. Colours are tokens in `styles/index.css` (`abyss`, `hull`, `raised`, `line`, `ink`, `mute`, `cyan`, `amber`). No raw hex in components; 3D object colours live in `stage/objects.ts`, and the colour names people can say in `shared/workspace.ts`.
- One typeface, Saira. `font-wide` is for headings and the name.
- The core is JAY's identity and must stay original. Do not imitate film or commercial assistants.
- `renderCore.ts` only draws. `AiCore.tsx` owns timing and state. Its outer arcs are live data: CPU on the left, memory on the right. Listening flows inwards with the microphone, thinking orbits, speaking draws the real waveform and flows outwards. Keep the three recognisable without motion.
- Respect `prefers-reduced-motion`, keep everything reachable by keyboard, and label icon buttons.
- Motion explains a change (what appeared, moved or is running) and stays under about 700 ms. Use `animate-enter` for things that appear.
- Anything that can't be undone uses `ConfirmButton`.
- JAY is calm, intelligent, confident, professional and occasionally witty. Interface text follows the same voice, without the jokes.
- Copy is plain and friendly. Errors say what happened and what to do next.

## Code style

- No `any` and no non-null `!`. Named exports only. Two spaces, single quotes, no semicolons.
- Factory functions with injected dependencies in the main process, so logic is testable without Electron.
- Comments explain why, not what.
