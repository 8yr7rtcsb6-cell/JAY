import { openDevice } from './media'
import { LISTEN_RATE } from '@shared/voice'
import workletUrl from './capture.worklet.ts?worker&url'
import { loudness } from './level'

export interface Capture {
  /** Loudness right now, 0 to 1. */
  level: () => number
  /** Lets go of the microphone. */
  close: () => void
}

/** Opens the microphone and hands over its sound, ten pieces a second. */
export async function openMicrophone(
  deviceId: string,
  onSound: (samples: Float32Array) => void,
  onLost: () => void
): Promise<Capture> {
  const stream = await openDevice('audio', deviceId, {
    channelCount: 1,
    // Takes JAY's own voice out of the recording, so it doesn't answer itself.
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  })
  const context = new AudioContext({ sampleRate: LISTEN_RATE })
  const close = (): void => {
    for (const track of stream.getTracks()) track.stop()
    void context.close()
  }
  try {
    await context.audioWorklet.addModule(workletUrl)
    const source = context.createMediaStreamSource(stream)
    const worklet = new AudioWorkletNode(context, 'capture', { numberOfOutputs: 0 })
    worklet.port.onmessage = (event: MessageEvent<Float32Array>) => onSound(event.data)
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    source.connect(worklet)
    // Fires when the device is unplugged, not when JAY closes it.
    stream.getAudioTracks()[0]?.addEventListener('ended', onLost)
    const wave = new Float32Array(analyser.fftSize)
    return { level: () => loudness(analyser, wave), close }
  } catch (error) {
    close()
    throw error
  }
}
