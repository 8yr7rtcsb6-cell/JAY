import type { AssetFormat } from '@shared/assets'

/** What each file is good for, in the order most people need them. */
export const EXPORTS: { format: AssetFormat; name: string; use: string }[] = [
  { format: 'glb', name: 'GLB', use: 'Everything: materials, textures, parts' },
  { format: 'gltf', name: 'glTF', use: 'The same as readable text' },
  { format: 'stl', name: 'STL', use: '3D printing, shape only' },
  { format: 'obj', name: 'OBJ', use: 'Other 3D software, plain colours' },
  { format: 'ply', name: 'PLY', use: 'Scanning software, plain colours' }
]
