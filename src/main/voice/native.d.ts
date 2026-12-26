/** The parts JAY uses. Neither package ships usable types. */
declare module 'sherpa-onnx-node' {
  interface Wave {
    samples: Float32Array
    sampleRate: number
  }
  export interface OnlineStream {
    acceptWaveform(wave: Wave): void
  }
  export class KeywordSpotter {
    constructor(config: object)
    createStream(): OnlineStream
    isReady(stream: OnlineStream): boolean
    decode(stream: OnlineStream): void
    reset(stream: OnlineStream): void
    getResult(stream: OnlineStream): { keyword: string }
  }
  export class Vad {
    constructor(config: object, bufferSeconds: number)
    acceptWaveform(samples: Float32Array): void
    isEmpty(): boolean
    isDetected(): boolean
    pop(): void
  }
  export class OfflineTts {
    static createAsync(config: object): Promise<OfflineTts>
    generateAsync(request: {
      text: string
      sid: number
      speed: number
      enableExternalBuffer: boolean
      generationConfig: {
        speed: number
        sid: number
        silenceScale: number
        phonemeCodepoints: number[][]
      }
    }): Promise<Wave>
  }
}
