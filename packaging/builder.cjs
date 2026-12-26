'use strict'
const { join } = require('node:path')

/** What the camera, the microphone and the network are for. macOS shows these sentences when it asks. */
const MAC_REASONS = {
  NSCameraUsageDescription: 'JAY shows the camera picture and follows your hands on this computer. A picture only leaves it when you add it to a message.',
  NSMicrophoneUsageDescription: 'JAY turns your speech into text on this computer.',
  NSLocalNetworkUsageDescription: 'JAY connects to the machines you add in Forge, and to Ollama or Whisper on another computer if you set that up.'
}

module.exports = {
  appId: 'app.jay.desktop',
  productName: 'JAY',
  copyright: 'Copyright © 2026 JAY contributors',
  electronVersion: process.env.JAY_ELECTRON,
  directories: { output: process.env.JAY_OUTPUT, buildResources: __dirname },
  artifactName: 'JAY-Mark-I-${version}-${os}-${arch}.${ext}',
  files: [
    'out', 'launcher', 'resources', 'package.json', 'node_modules',
    // Left out because JAY never opens them: other builds of the same code, and the part of PDF.js that draws.
    '!**/*.{map,d.ts,d.mts,d.cts}', '!node_modules/@napi-rs/**', '!node_modules/pdfjs-dist/{build,web,image_decoders,types}/**', '!node_modules/@anthropic-ai/sdk/src/**'
  ],
  // Native code opens these itself, and it can't look inside the archive.
  asarUnpack: ['resources/voice/**', '**/*.node', '**/*.so', '**/*.dll', '**/*.dylib', 'node_modules/@esbuild/**'],
  extraResources: [{ from: join(__dirname, '..', 'docs'), to: 'docs' }, { from: join(__dirname, '..', 'LICENSE'), to: 'LICENSE.txt' }],
  npmRebuild: false,
  publish: null,
  electronLanguages: ['en-US', 'en-GB', 'en'],
  // Built into the program itself: it runs JAY's own archive, unchanged, and can't be turned into a bare Node.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false
  },
  win: { target: ['nsis'], icon: join(__dirname, 'icon.png') },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false, license: join(__dirname, 'licence.txt') },
  mac: {
    // A disk image can only be made on a Mac. scripts/package.mjs signs the app and puts it into a zip.
    target: ['dir'], category: 'public.app-category.productivity', icon: join(__dirname, 'icon.png'), identity: null, minimumSystemVersion: '13.0', extendInfo: MAC_REASONS
  },
  rpm: { compression: 'gzip' },
  linux: {
    // No AppImage: it starts programs without Chromium's sandbox wherever a system limits user namespaces, and says nothing.
    target: ['deb', 'rpm', 'tar.gz'], icon: join(__dirname, 'icon.png'), category: 'Utility', executableName: 'jay', maintainer: 'JAY contributors',
    synopsis: 'Local-first AI assistant', description: 'A local-first desktop AI assistant with a 3D workspace, voice, hand tracking and tools for making things.',
    vendor: 'JAY contributors', desktop: { entry: { Name: 'JAY', StartupWMClass: 'jay' } }
  },
  // A single-threaded xz takes seven minutes for a few MB less.
  deb: { compression: 'gz', recommends: ['libsecret-1-0', 'gnome-keyring'] }
}
