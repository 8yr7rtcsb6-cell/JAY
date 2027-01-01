# JAY

**JAY Mark I, version 0.6.1, public beta.** A desktop AI assistant that runs on your own computer. Free, open source, and it works offline. One account opens it on all your computers, or stays on just one, as you like. You can add paid AI services with your own API keys if you like.

It chats, listens and speaks, sees what you show it, builds in 3D with your hands or your words, designs exact parts, prepares files for 3D printers and other machines, helps with files and documents, and learns new skills.

> **This is a test version.** JAY has never been connected to a physical machine, and its Windows and ARM Linux versions have never been started, and its Mac version was only opened by one person. See [what is tested, and what isn't](docs/TESTING.md).

**[Download JAY](https://github.com/8yr7rtcsb6-cell/jay/releases/latest)** for Mac, Windows or Linux. [Installation](docs/INSTALLATION.md) says which file you need.

## Documents

All of them are in JAY too, under **Settings → About and help**.

- [User manual](docs/USER_MANUAL.md)
- [Installation](docs/INSTALLATION.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Privacy](docs/PRIVACY.md)
- [Release notes](docs/RELEASE_NOTES.md)
- [What is tested, and what isn't](docs/TESTING.md)
- [Licences](docs/THIRD_PARTY.md)
- [Running JAY for others](docs/RUNNING_JAY.md), for whoever runs the online accounts

## Run it from source

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
npm install
```

```bash
npm run dev
```

The first time, you create an account and save its recovery code. Then a short setup walks you through the rest. For AI chat, install [Ollama](https://ollama.com/download).

`npm start` runs the finished version, `npm test` the tests, and `npm run prices` refreshes the list of what paid models cost. Architecture and conventions are in [CLAUDE.md](CLAUDE.md).

## Build the web page

It is for signing in and for the administration, from any browser.

```bash
npm run build:web
```

```bash
npm run web
```

The first writes `dist/web`, the second shows it on http://localhost:8788. [Running JAY for others](docs/RUNNING_JAY.md) says how to put it online.

## Build the installers

```bash
npm run build
```

```bash
npm run package -- linux-x64 win32-x64
```

They end up in `dist/`, with their checksums. Linux can build all of them: `linux-x64`, `linux-arm64`, `win32-x64`, `win32-arm64`, `darwin-arm64` and `darwin-x64`. For the `.rpm` it needs `rpm`, and for macOS [rcodesign](https://github.com/indygreg/apple-platform-rs), with `JAY_RCODESIGN` set to its path if it isn't on the `PATH`. Nothing is signed with a name, so Windows and macOS warn whoever installs it.

## Licence

JAY's own code is [MIT](LICENSE). The installers contain [eSpeak NG](https://github.com/espeak-ng/espeak-ng), so as a whole they are under the GPL, version 3: whoever passes them on also has to offer the complete source. [Licences](docs/THIRD_PARTY.md) lists everything inside, and `npm run licences` writes that list anew.
