class Tap extends AudioWorkletProcessor {
  process(inputs, outputs) {
    const samples = inputs[0][0]
    if (!samples) return true
    outputs[0][0].set(samples)
    let first = -1,
      last = -1
    for (let i = 0; i < samples.length; i++)
      if (Math.abs(samples[i]) > 0.001) {
        if (first < 0) first = i
        last = i
      }
    if (first >= 0) this.port.postMessage([currentFrame + first, currentFrame + last])
    return true
  }
}
registerProcessor('tap', Tap)
