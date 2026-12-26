const DRAG_TYPE = 'application/x-jay-asset'

export function startAssetDrag(event: React.DragEvent, id: string): void {
  event.dataTransfer.setData(DRAG_TYPE, id)
  event.dataTransfer.effectAllowed = 'copyMove'
}
export const carriesAsset = (data: DataTransfer): boolean => data.types.includes(DRAG_TYPE)
export const draggedAsset = (data: DataTransfer): string | null => data.getData(DRAG_TYPE) || null
