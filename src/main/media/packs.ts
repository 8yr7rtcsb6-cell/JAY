import { release } from 'node:os'
import type { PackId } from '@shared/media'

export interface PackFile {
  /** What the file is called on disk. */
  name: string
  url: string
  bytes: number
  sha256: string
}
export interface Pack {
  /** Part of the folder's name, so that a new one never mixes with an old one. */
  version: string
  files: PackFile[]
  /** The one file is an archive, and what is in it counts. */
  archive?: true
}

const HUB = 'https://huggingface.co'
const ENGINE = 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin'

/** stable-diffusion.cpp, MIT. The builds of its own project, with Metal on a Mac and Vulkan elsewhere. */
const ENGINES: Partial<Record<string, PackFile>> = {
  darwin: { name: 'engine.zip', url: `${ENGINE}-Darwin-macOS-26.7.3-arm64.zip`, bytes: 49_982_121, sha256: '102e391f5a3cebfba1c31aa78d00bf3f26a6f5fcb013e5100797234af396a904' },
  'win32-x64': { name: 'engine.zip', url: `${ENGINE}-win-vulkan-x64.zip`, bytes: 23_999_917, sha256: '8deed846e8ca3d3aff009f64bbde37b23719b9484e8fd091382640bfecce694a' },
  'linux-x64': { name: 'engine.zip', url: `${ENGINE}-Linux-Ubuntu-24.04-x86_64-vulkan.zip`, bytes: 40_653_433, sha256: '62a5d3f3913ec80cda499c2d2bd52e6d2e49eff6aa021dfbb2a5aa2bb8193d61' }
}

/** Fixed commits with checksums, so nobody can swap a file after JAY was released. All of it is Apache-2.0 or MIT. */
const MODELS: Record<Exclude<PackId, 'engine'>, Pack> = {
  // FLUX.2 [klein] 4B by Black Forest Labs, Qwen3 4B, which reads the words, and the small decoder.
  picture: {
    version: '1',
    files: [
      { name: 'model.gguf', url: `${HUB}/leejet/FLUX.2-klein-4B-GGUF/resolve/3b1f5a9dc3abb32238b053aeb3d823c30afdacbd/flux-2-klein-4b-Q4_0.gguf`, bytes: 2_460_378_560, sha256: 'd1023499ef3f2f82ff7c50e6778495195c1b6cc34835741778868428111f9ff4' },
      { name: 'words.gguf', url: `${HUB}/unsloth/Qwen3-4B-GGUF/resolve/22c9fc8a8c7700b76a1789366280a6a5a1ad1120/Qwen3-4B-Q4_K_M.gguf`, bytes: 2_497_281_312, sha256: 'f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a' },
      { name: 'decoder.safetensors', url: `${HUB}/black-forest-labs/FLUX.2-small-decoder/resolve/a3efc24f613ef42d9428af62fdbd6f5fd8856c4a/full_encoder_small_decoder.safetensors`, bytes: 249_519_092, sha256: 'ea4273f02d1fafbf8e1d1c2cf6018ed8748652eb0bf34f2dd91171f16f15ab62' }
    ]
  },
  // FastWan2.2 5B, which needs three steps instead of thirty, UMT5, which reads the words, Wan's decoder,
  // and a tiny one by Ollin Boer Bohan, which is a little softer and a hundred times as fast.
  video: {
    version: '1',
    files: [
      { name: 'model.gguf', url: `${HUB}/Green-Sky/FastWan2.2-TI2V-5B-FullAttn-GGUF/resolve/3e8fe5537b1200654868aa24ea8d0f4012fb3a1e/FastWan2.2-TI2V-5B-q6_k.gguf`, bytes: 4_210_247_200, sha256: '416a87e30f2328dbefd7666ac90b395ead74f443748ff31c83483ac4ac6121cc' },
      { name: 'words.gguf', url: `${HUB}/city96/umt5-xxl-encoder-gguf/resolve/b535255bee98c2b0a59ea7c0ae2dcd0c6657b3b7/umt5-xxl-encoder-Q4_K_M.gguf`, bytes: 3_655_145_312, sha256: '17cf97a5bbbc60a646d6105b832b6f657ce904a8a1ad970e4b59df0c67584a40' },
      { name: 'decoder.safetensors', url: `${HUB}/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/5df3a4a3ed0628002308022198249dbbbd045d09/split_files/vae/wan2.2_vae.safetensors`, bytes: 1_409_400_960, sha256: 'e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156' },
      { name: 'small.safetensors', url: 'https://raw.githubusercontent.com/madebyollin/taehv/9055eee0391548d1787938d040a161cbe396bf98/safetensors/taew2_2.safetensors', bytes: 22_848_048, sha256: 'b84609b2a133d48434bd9636bfcb44bf05168dc436e2d3cecf26256faa1f5325' }
    ]
  },
  // Wan2.2 TI2V 5B itself. It uses the other two files of `video`.
  full: {
    version: '1',
    files: [
      { name: 'model.gguf', url: `${HUB}/QuantStack/Wan2.2-TI2V-5B-GGUF/resolve/57437632ddd08bdcbd1508c866aa22e126ed51d2/Wan2.2-TI2V-5B-Q8_0.gguf`, bytes: 5_400_179_040, sha256: '57bece983817ab2f957546683bb670f13be7d99022d45674840cd999a050ea8f' }
    ]
  }
}

/** Darwin 25 is macOS 26. The program's own builds don't start on anything older. */
const OLDEST_DARWIN = 25

/** Why the program can't run on this computer, or null. */
export function unsupportedOn(platform: string, arch: string, system: string): string | null {
  if (platform === 'darwin') return Number(system.split('.')[0]) >= OLDEST_DARWIN ? null : 'Making pictures and videos needs macOS 26 or newer on a Mac.'
  return ENGINES[`${platform}-${arch}`] ? null : 'The program that makes pictures and videos doesn’t exist for this kind of processor yet.'
}
export const unsupportedHere = (): string | null => unsupportedOn(process.platform, process.arch, release())

export function packsFor(platform: string, arch: string): Partial<Record<PackId, Pack>> {
  const engine = ENGINES[platform === 'darwin' ? platform : `${platform}-${arch}`]
  return { ...MODELS, ...(engine ? { engine: { version: '400a530', files: [engine], archive: true } } : {}) }
}
