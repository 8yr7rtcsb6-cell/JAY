const DRAG_TYPE = 'application/x-jay-work'

export function startWorkDrag(event: React.DragEvent, id: string): void {
  event.dataTransfer.setData(DRAG_TYPE, id)
  event.dataTransfer.effectAllowed = 'move'
}
export const carriesWork = (data: DataTransfer): boolean => data.types.includes(DRAG_TYPE)
export const draggedWork = (data: DataTransfer): string | null => data.getData(DRAG_TYPE) || null
