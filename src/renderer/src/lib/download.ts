/** Offers a file through the system's save dialog. */
export function download(content: Blob, fileName: string): void {
  const url = URL.createObjectURL(content)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName.replace(/[\\/:*?"<>|]+/g, '-')
  link.click()
  // The browser needs the URL until it has started reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
