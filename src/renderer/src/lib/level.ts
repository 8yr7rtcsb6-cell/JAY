/** Loudness of what an analyser hears right now, 0 to 1. */
export function loudness(analyser: AnalyserNode, wave: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(wave)
  const power = wave.reduce((sum, value) => sum + value * value, 0) / wave.length
  // Speech sits around 0.02 to 0.2, so lift it into a range that is easy to see.
  return Math.min(1, Math.sqrt(power) * 5)
}
