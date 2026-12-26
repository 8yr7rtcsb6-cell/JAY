import { useEffect, useState } from 'react'

/** Turns a getUserMedia failure into something the user can act on. */
export function describeMediaError(error: unknown, device: 'camera' | 'microphone'): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotFoundError':
      return `No ${device} found. Connect one and try again.`
    case 'NotAllowedError':
      return `JAY isn’t allowed to use the ${device}. Allow it in your system’s privacy settings.`
    case 'NotReadableError':
      return `The ${device} is busy. Close other apps that use it and try again.`
    default:
      return `The ${device} could not start.`
  }
}

/**
 * Opens the device the user picked, or the default one when it isn't connected.
 * Chromium takes an `ideal` device as a mere hint and may open another, so this asks for the exact one.
 */
export async function openDevice(
  kind: 'video' | 'audio',
  deviceId: string,
  constraints: MediaTrackConstraints
): Promise<MediaStream> {
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        [kind]: { ...constraints, deviceId: { exact: deviceId } }
      })
    } catch (error) {
      const isGone = error instanceof Error && ['OverconstrainedError', 'NotFoundError'].includes(error.name)
      if (!isGone) throw error
    }
  }
  return navigator.mediaDevices.getUserMedia({ [kind]: constraints })
}

/** Lists devices. Their names stay hidden until the user has granted access once. */
export function useDevices(kind: 'videoinput' | 'audioinput'): MediaDeviceInfo[] {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    let current = true
    const refresh = async (): Promise<void> => {
      const all = await navigator.mediaDevices.enumerateDevices()
      if (current) setDevices(all.filter((device) => device.kind === kind && device.deviceId))
    }
    void refresh()
    const onChange = (): void => void refresh()
    navigator.mediaDevices.addEventListener('devicechange', onChange)
    return () => {
      current = false
      navigator.mediaDevices.removeEventListener('devicechange', onChange)
    }
  }, [kind])
  return devices
}
