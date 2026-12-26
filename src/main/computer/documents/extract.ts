/// <reference path="./pdfjs.d.ts" />
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { extensionOf } from '@shared/computerWords'
import { openZip } from './zip'

export type Unit = 'page' | 'slide' | 'sheet' | 'part'
export interface Extracted {
  unit: Unit
  pages: string[]
}
/** Something to tell the user. Other errors mean that the file is damaged. */
export class ExtractError extends Error {}

const MOST_PAGES = 2000
/** About ten thick novels. */
const MOST_TEXT = 12_000_000
const PART = 3000

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ' }
const unescape = (text: string): string =>
  text.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, code: string) => {
    if (!code.startsWith('#')) return ENTITIES[code.toLowerCase()] ?? whole
    const value = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : ''
  })
const tidy = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[^\S\n\t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
const withoutTags = (xml: string): string => tidy(unescape(xml.replace(/<[^>]*>/g, '')))

/** Cuts long text into parts at the ends of paragraphs, so a model can get some of them. */
function inParts(text: string): string[] {
  const parts: string[] = []
  let part = ''
  for (const line of text.split('\n')) {
    if (part.length + line.length > PART && part) {
      parts.push(part)
      part = ''
    }
    // A line without an end, as in minified files.
    for (let at = 0; at < line.length || at === 0; at += PART) part += `${line.slice(at, at + PART)}${at + PART < line.length ? '' : '\n'}`
  }
  return [...parts, part].map((entry) => entry.trim()).filter(Boolean)
}
const byNumber = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true })

function word(zip: ReturnType<typeof openZip>): Extracted {
  const xml = zip.read('word/document.xml')
  if (xml === null) throw new Error('no text')
  const text = withoutTags(xml.replace(/<w:instrText[^>]*>[^<]*<\/w:instrText>/g, '').replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>\s*<\/w:tc>/g, ' | ').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n'))
  return { unit: 'part', pages: inParts(text) }
}
function powerpoint(zip: ReturnType<typeof openZip>): Extracted {
  const slides = zip.names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort(byNumber)
  return { unit: 'slide', pages: slides.map((name) => withoutTags((zip.read(name) ?? '').replace(/<\/a:p>/g, '\n'))) }
}
function excel(zip: ReturnType<typeof openZip>): Extracted {
  const shared = [...(zip.read('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, entry = '']) => withoutTags(entry.replace(/<rPh[\s\S]*?<\/rPh>/g, '')))
  const titles = [...(zip.read('xl/workbook.xml') ?? '').matchAll(/<sheet [^>]*?name="([^"]*)"/g)].map(([, name = '']) => unescape(name))
  const sheets = zip.names.filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort(byNumber)
  return {
    unit: 'sheet',
    pages: sheets.flatMap((name, index) => {
      const rows = [...(zip.read(name) ?? '').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(([, row = '']) =>
        [...row.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, about = '', cell = '']) => {
          const value = /<v>([^<]*)<\/v>/.exec(cell)?.[1] ?? ''
          const column = /r="([A-Z]+)/.exec(about)?.[1] ?? ''
          const shown = /t="s"/.test(about) ? (shared[Number(value)] ?? '') : /t="inlineStr"/.test(about) ? withoutTags(cell) : unescape(value)
          return shown && `${column}: ${shown}`
        }).filter(Boolean).join(' | ')
      ).filter(Boolean)
      return inParts(rows.join('\n')).map((part) => `Sheet “${titles[index] ?? index + 1}”\n${part}`)
    })
  }
}
function openDocument(zip: ReturnType<typeof openZip>, extension: string): Extracted {
  const xml = (zip.read('content.xml') ?? '').replace(/<text:tab\/>/g, '\t').replace(/<text:s(?: [^>]*)?\/>/g, ' ').replace(/<text:line-break\/>/g, '\n')
  const lines = (part: string): string => withoutTags(part.replace(/<\/text:p>\s*<\/table:table-cell>/g, ' | ').replace(/<\/(?:text:p|text:h|table:table-row)>/g, '\n'))
  if (extension === 'odp') return { unit: 'slide', pages: [...xml.matchAll(/<draw:page [\s\S]*?<\/draw:page>/g)].map(([page]) => lines(page)) }
  if (extension === 'ods') {
    return { unit: 'sheet', pages: [...xml.matchAll(/<table:table [^>]*?table:name="([^"]*)"[\s\S]*?<\/table:table>/g)].flatMap(([sheet, name = '']) => inParts(lines(sheet)).map((part) => `Sheet “${unescape(name)}”\n${part}`)) }
  }
  return { unit: 'part', pages: inParts(lines(xml.replace(/^[\s\S]*?<office:body>/, ''))) }
}

/** Character tables that come with PDF.js. Without them, Chinese, Japanese and Korean files read as nonsense. */
class Tables {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    // The name comes out of the document, so it may only be a name.
    if (kind !== 'cMapUrl' || !/^[\w-]+\.bcmap$/.test(filename)) throw new Error('Not needed to read text')
    const folder = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
    return new Uint8Array(await readFile(join(folder, 'cmaps', filename)))
  }
}

async function pdf(bytes: Buffer): Promise<Extracted> {
  // PDF.js looks for a browser's worker inside Electron. This process is one already, so it gets the code right away.
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  Object.assign(globalThis, { pdfjsWorker: worker })
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, useWasm: false, cMapPacked: true, BinaryDataFactory: Tables, stopAtErrors: false, verbosity: VerbosityLevel.ERRORS })
  try {
    const document = await task.promise
    const pages: string[] = []
    let length = 0
    for (let number = 1; number <= Math.min(document.numPages, MOST_PAGES) && length < MOST_TEXT; number++) {
      const page = await document.getPage(number)
      const { items } = await page.getTextContent()
      let text = ''
      let line: number | null = null
      for (const item of items) {
        if (!('str' in item)) continue
        const y = Number(item.transform[5])
        // Some files never mark the end of a line, but the next one always starts lower.
        if (line !== null && item.str && Math.abs(y - line) > (item.height || 8) * 0.6 && !text.endsWith('\n')) text += '\n'
        text += item.str + (item.hasEOL ? '\n' : '')
        if (item.str) line = y
      }
      page.cleanup()
      pages.push(tidy(text))
      length += text.length
    }
    return { unit: 'page', pages }
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') throw new ExtractError('This PDF is locked with a password. Save a copy without one, and I can read that.')
    throw error
  } finally {
    await task.destroy()
  }
}

function plainText(bytes: Buffer, extension: string): Extracted {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null
  if (!wide && bytes.subarray(0, 8000).includes(0)) throw new ExtractError('This isn’t a text file, whatever its name says.')
  let text: string
  try {
    text = new TextDecoder(wide ?? 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  const isWeb = extension === 'html' || extension === 'htm'
  const shown = isWeb ? withoutTags(text.replace(/<(script|style|head|template)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(?:br|\/p|\/h\d|\/li|\/tr|\/div)\b[^>]*>/gi, '\n')) : text
  return { unit: 'part', pages: inParts(shown) }
}

/** Gets the text out of a document. Runs in a process of its own, because files can be made to do harm. */
export async function extract(name: string, bytes: Buffer): Promise<Extracted> {
  const extension = extensionOf(name)
  if (bytes.length === 0) throw new ExtractError('This file is empty.')
  const read = async (): Promise<Extracted> => {
    if (extension === 'pdf') return pdf(bytes)
    if (extension === 'docx') return word(openZip(bytes))
    if (extension === 'pptx') return powerpoint(openZip(bytes))
    if (extension === 'xlsx') return excel(openZip(bytes))
    if (['odt', 'ods', 'odp'].includes(extension)) return openDocument(openZip(bytes), extension)
    return plainText(bytes, extension)
  }
  const { unit, pages } = await read()
  if (!pages.some((page) => page.trim())) {
    throw new ExtractError(extension === 'pdf' ? 'This PDF has no text in it, only pictures of pages, as scanners make them. I can’t read those as a document. Open it and show me the page as a picture instead.' : 'There’s no text in this file.')
  }
  return { unit, pages }
}
