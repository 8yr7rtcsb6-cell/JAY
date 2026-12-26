import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createReadDocument, type ReaderProcess } from '../src/main/computer/documents/client'
import { extract, ExtractError } from '../src/main/computer/documents/extract'
import { choosePassages, spans } from '../src/main/computer/documents/passages'
import type { ReadReply } from '../src/main/computer/documents/reader'
import { openZip } from '../src/main/computer/documents/zip'

/** A zip with packed files, the way Office writes it. */
function zip(files: Record<string, string | Buffer>): Buffer {
  const [parts, index]: [Buffer[], Buffer[]] = [[], []]
  let at = 0
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content)
    const [local, central] = [Buffer.alloc(30), Buffer.alloc(46)]
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(name.length, 26)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(at, 42)
    parts.push(local, Buffer.from(name), data)
    index.push(central, Buffer.from(name))
    at += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...index, end])
}

function pdf(pages: string[], extra = ''): Buffer {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  for (const [index, text] of pages.entries()) {
    const stream = text.split('\n').map((line, row) => `BT /F1 12 Tf 72 ${700 - row * 16} Td (${line}) Tj ET`).join('\n')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + index * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  }
  let out = '%PDF-1.4\n'
  const at = objects.map((object, index) => {
    const start = out.length
    out += `${index + 1} 0 obj\n${object}\nendobj\n`
    return start
  })
  const start = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((entry) => `${String(entry).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R ${extra}>>\nstartxref\n${start}\n%%EOF`
  return Buffer.from(out, 'latin1')
}

describe('reading documents', () => {
  it('reads each page of a PDF, line by line', async () => {
    expect(await extract('a.pdf', pdf(['Rent is 900\nPets are fine', 'Second page']))).toEqual({ unit: 'page', pages: ['Rent is 900\nPets are fine', 'Second page'] })
  })
  it('says so when a PDF holds only pictures of pages', async () => {
    await expect(extract('scan.pdf', pdf(['']))).rejects.toThrow(/no text in it/)
  })
  it('reads Word', async () => {
    const xml = '<w:document><w:p><w:r><w:t>Caf&#233; &amp; bar</w:t></w:r></w:p><w:p><w:r><w:t>Second</w:t><w:tab/><w:t>line</w:t></w:r></w:p><w:tr><w:tc><w:p><w:t>Rent</w:t></w:p></w:tc><w:tc><w:p><w:t>900</w:t></w:p></w:tc></w:tr></w:document>'
    expect(await extract('a.docx', zip({ 'word/document.xml': xml }))).toEqual({ unit: 'part', pages: ['Café & bar\nSecond\tline\nRent | 900 |'] })
  })
  it('reads Excel with its column letters and sheet names', async () => {
    const files = {
      'xl/workbook.xml': '<sheets><sheet name="Costs" sheetId="1"/></sheets>',
      'xl/sharedStrings.xml': '<sst><si><t>Rent</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"/><c r="C1"><v>900</v></c></row></sheetData>'
    }
    expect((await extract('a.xlsx', zip(files))).pages).toEqual(['Sheet “Costs”\nA: Rent | C: 900'])
  })
  it('reads slides in their order', async () => {
    const slide = (text: string): string => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`
    expect(await extract('a.pptx', zip({ 'ppt/slides/slide10.xml': slide('Ten'), 'ppt/slides/slide2.xml': slide('Two') }))).toEqual({ unit: 'slide', pages: ['Two', 'Ten'] })
  })
  it('reads web pages without scripts, and old encodings', async () => {
    expect((await extract('a.html', Buffer.from('<head><title>x</title></head><script>alert(1)</script><p>Hello</p><!-- hidden -->'))).pages).toEqual(['Hello'])
    expect((await extract('a.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9]))).pages).toEqual(['café'])
  })
  it.each([
    ['empty.pdf', Buffer.alloc(0)], ['noise.pdf', Buffer.from('not a pdf')], ['noise.docx', Buffer.from('PK nothing')], ['program.txt', Buffer.from([1, 0, 0, 2])],
    ['other.docx', zip({ 'x.xml': 'x' })], ['short.xlsx', zip({ a: 'x' }).subarray(20)]
  ])('fails cleanly on %s', async (name, bytes) => {
    await expect(extract(name, bytes)).rejects.toThrow()
  })
  it('stops a small zip that unpacks to a huge one', async () => {
    const bomb = zip({ 'word/document.xml': Buffer.alloc(80 * 1024 * 1024, 0x61) })
    expect(bomb.length).toBeLessThan(200_000)
    await expect(extract('bomb.docx', bomb)).rejects.toThrow()
    expect(openZip(zip({ a: 'ok' })).read('a')).toBe('ok')
  })
})

describe('long documents', () => {
  const pages = Array.from({ length: 60 }, (_, index) => `${'Ordinary words about the building. '.repeat(20)}${index === 41 ? 'The deposit is 1800.' : ''}`)
  it('gives everything when it fits', () => {
    expect(choosePassages({ unit: 'page', pages: ['one', '', 'three'] }, 'x', 1000)).toEqual({ text: '[page 1]\none\n\n[page 3]\nthree', note: null })
  })
  it('picks the pages the question is about, and says how many it read', () => {
    const { text, note } = choosePassages({ unit: 'page', pages }, 'How high is the deposit?', 5000)
    expect(text).toContain('1800')
    expect(text.length).toBeLessThanOrEqual(5000)
    expect(note).toMatch(/^Read \d+ of 60 pages: .*42/)
  })
  it('reads from beginning to end for a summary, and pages that are named', () => {
    const summary = choosePassages({ unit: 'page', pages }, 'Summarise this document.', 6000)
    expect(summary.text).toContain('[page 1]')
    expect(summary.text).toContain('[page 60]')
    expect(choosePassages({ unit: 'page', pages }, 'What is on page 17?', 3000).text).toContain('[page 17]')
    expect(spans([1, 2, 3, 5, 9, 10])).toBe('1 to 3, 5, 9, 10')
  })
})

describe('the process that reads', () => {
  const reader = (act: (on: { message?: (reply: ReadReply) => void; exit?: () => void }) => void): (() => ReaderProcess) & { killed: number } => {
    const start = Object.assign((): ReaderProcess => {
      const on: Parameters<typeof act>[0] = {}
      return {
        once: ((event: 'message' | 'exit', listener: never) => Object.assign(on, { [event]: listener })) as ReaderProcess['once'],
        kill: () => void start.killed++,
        postMessage: () => act(on)
      }
    }, { killed: 0 })
    return start
  }
  it('passes the text on, and ends', async () => {
    const start = reader(({ message }) => message?.({ ok: true, value: { unit: 'page', pages: ['x'] } }))
    expect(await createReadDocument(start)('a.pdf', new Uint8Array(1))).toEqual({ unit: 'page', pages: ['x'] })
    expect(start.killed).toBe(1)
  })
  it('survives a crash and a file that never ends', async () => {
    await expect(createReadDocument(reader(({ exit }) => exit?.()))('a.pdf', new Uint8Array(1))).rejects.toThrow(/damaged/)
    const stuck = reader(() => undefined)
    await expect(createReadDocument(stuck, 20)('a.pdf', new Uint8Array(1))).rejects.toThrow(/too long/)
    expect(stuck.killed).toBe(1)
    expect(new ExtractError('x')).toBeInstanceOf(Error)
  })
})
