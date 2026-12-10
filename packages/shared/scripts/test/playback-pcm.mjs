export async function attachPcmTap() {
  const context = new AudioContext({ sampleRate: 48000 })
  await context.resume()
  await context.audioWorklet.addModule('/playback-worklet.js')
  const node = new AudioWorkletNode(context, 'tap')
  const blocks = []
  node.port.onmessage = ({ data }) => blocks.push(data)
  node.connect(context.destination)
  return {
    attach(audio) {
      context.createMediaElementSource(audio).connect(node)
    },
    async gap() {
      await context.close()
      // Search only the middle of the two-second render. Report longest run between
      // non-silent blocks at the join, not device output, audibility or exact zero crossings.
      const origin = blocks[0][0],
        rate = context.sampleRate
      const gaps = blocks
        .slice(1)
        .map(([first], i) => ({ at: (blocks[i][1] - origin) / rate, samples: first - blocks[i][1] - 1 }))
        .filter((g) => g.at >= 0.85 && g.at <= 1.15)
      if (!gaps.length || (blocks.at(-1)[1] - origin) / rate < 1.9) throw Error('incomplete PCM capture')
      return (Math.max(...gaps.map((g) => g.samples)) * 1000) / rate
    },
  }
}
