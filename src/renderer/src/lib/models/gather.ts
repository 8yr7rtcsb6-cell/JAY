import { ASSET_LIMITS, extensionOf, formatOf, isRemote, referencesOf, tidyPath, type AssetUpload } from '@shared/assets'

/** A file the user picked or dropped, with its place inside a dropped folder. */
export interface Picked {
  path: string
  file: File
}

export interface Problem {
  file: string
  message: string
}

const MOST_ENTRIES = 2000
/** Formats people may expect to work. */
const OTHER_MODELS = ['fbx', '3mf', 'iges', 'igs', 'dae', 'blend', '3ds', 'usdz', 'usd', 'usda', 'usdc', 'max', 'c4d', 'skp', 'f3d', 'scad']

const nameOf = (path: string): string => path.split('/').at(-1) ?? path

async function walk(entry: FileSystemEntry, found: Picked[]): Promise<void> {
  if (found.length >= MOST_ENTRIES) return
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
    found.push({ path: tidyPath(encodeURIComponent(entry.fullPath)), file })
    return
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  // It hands out a folder in pieces, and says it is done with an empty one.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (batch.length === 0) return
    for (const next of batch) await walk(next, found)
  }
}

export const carriesFiles = (data: DataTransfer): boolean => data.types.includes('Files')

/** Everything that was dropped, also inside folders. Call it right in the event, before anything else. */
export async function pickedFrom(data: DataTransfer): Promise<Picked[]> {
  // Both have to be asked for right away. They are gone once the event is over.
  const items = [...data.items].map((item) => ({ entry: item.webkitGetAsEntry(), file: item.getAsFile() }))
  const found: Picked[] = []
  for (const { entry, file } of items) {
    if (entry) await walk(entry, found)
    // Some programs hand over a file without a place on the disk.
    else if (file) found.push({ path: file.name, file })
  }
  return found
}

export const pickedFromInput = (files: FileList): Picked[] =>
  [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }))

/** Finds what a model refers to: at that place, or else anywhere under the same name. */
function lookup(files: Picked[], folder: string, reference: string): Picked | undefined {
  const wanted = `${folder}${tidyPath(reference)}`.toLowerCase()
  const name = nameOf(wanted)
  return (
    files.find(({ path }) => path.toLowerCase() === wanted) ??
    files.find(({ path }) => nameOf(path).toLowerCase() === name)
  )
}

async function collect(model: Picked, files: Picked[]): Promise<AssetUpload['files']> {
  const folder = model.path.slice(0, model.path.length - nameOf(model.path).length)
  const upload: AssetUpload['files'] = []
  let size = 0
  const take = async (path: string, { file }: Picked): Promise<void> => {
    if (upload.some((entry) => entry.path.toLowerCase() === path.toLowerCase())) return
    size += file.size
    if (size > ASSET_LIMITS.bytes) throw new RangeError()
    const bytes = new Uint8Array(await file.arrayBuffer())
    upload.push({ path, bytes })
    // Only these name other files.
    if (!['gltf', 'obj', 'mtl'].includes(extensionOf(path))) return
    for (const reference of referencesOf(path, new TextDecoder().decode(bytes))) {
      const other = isRemote(reference) ? undefined : lookup(files, folder, reference)
      if (other && other.file !== model.file) await take(tidyPath(reference), other)
    }
  }
  // Characters that some systems don't allow in a file name.
  await take(nameOf(model.path).replace(/[<>:"|?*%#\u0000-\u001f]/g, '-'), model)
  return upload
}

/** Sorts dropped files into models with the textures and buffers that belong to them. */
export async function gather(files: Picked[]): Promise<{ uploads: AssetUpload[]; problems: Problem[] }> {
  const uploads: AssetUpload[] = []
  const problems: Problem[] = []
  for (const picked of files) {
    const file = nameOf(picked.path)
    const format = formatOf(file)
    const extension = extensionOf(file)
    if (!format) {
      if (OTHER_MODELS.includes(extension)) {
        problems.push({ file, message: `JAY can’t read ${extension.toUpperCase()} files. Export it as GLB, STL or OBJ first.` })
      }
      continue
    }
    try {
      uploads.push({ name: file.replace(/\.[^.]+$/, '').slice(0, 80) || 'Model', format, files: await collect(picked, files) })
    } catch (error) {
      const tooLarge = error instanceof RangeError
      if (!tooLarge && !(error instanceof SyntaxError)) console.error('Could not read a dropped file', error)
      problems.push({
        file,
        message: tooLarge
          ? `This model is larger than ${ASSET_LIMITS.bytes / 1024 / 1024} MB.`
          : 'This file couldn’t be read. It may be damaged.'
      })
    }
  }
  if (uploads.length === 0 && problems.length === 0) {
    const [first] = files
    problems.push({
      file: first && files.length === 1 ? nameOf(first.path) : 'These files',
      message: 'There’s no 3D model here. JAY reads STL, OBJ, GLB, glTF, PLY and STEP.'
    })
  }
  return { uploads, problems }
}
