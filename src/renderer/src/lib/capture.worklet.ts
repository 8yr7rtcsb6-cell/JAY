/** Runs on the audio thread. Collects the microphone's sound into pieces of a tenth of a second. */

declare const registerProcessor: (name: string, processor: new () => object) => void
declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

class Capture extends AudioWorkletProcessor {
  #piece = new Float32Array(sampleRate / 10)
  #filled = 0

  process([input]: Float32Array[][]): boolean {
    for (const sample of input?.[0] ?? []) {
      this.#piece[this.#filled++] = sample
      if (this.#filled < this.#piece.length) continue
      this.port.postMessage(this.#piece)
      this.#filled = 0
    }
    return true
  }
}

registerProcessor('capture', Capture)
