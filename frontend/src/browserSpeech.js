export function getSpeechRecognitionConstructor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export async function encodeRecordingAsWav(blob) {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) throw new Error("Audio conversion is not supported by this browser.");

  const context = new AudioContextConstructor();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    const mono = new Float32Array(buffer.length);
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const channelData = buffer.getChannelData(channel);
      for (let index = 0; index < channelData.length; index += 1) {
        mono[index] += channelData[index] / buffer.numberOfChannels;
      }
    }

    const ratio = buffer.sampleRate / 16000;
    const sampleCount = Math.floor(mono.length / ratio);
    const pcm = new Int16Array(sampleCount);
    for (let index = 0; index < sampleCount; index += 1) {
      const start = Math.floor(index * ratio);
      const end = Math.min(Math.floor((index + 1) * ratio), mono.length);
      let total = 0;
      for (let sourceIndex = start; sourceIndex < end; sourceIndex += 1) total += mono[sourceIndex];
      const sample = total / Math.max(end - start, 1);
      pcm[index] = Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767);
    }

    const wav = new ArrayBuffer(44 + pcm.byteLength);
    const view = new DataView(wav);
    const writeString = (offset, value) => {
      for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
    };
    writeString(0, "RIFF");
    view.setUint32(4, wav.byteLength - 8, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true);
    view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, pcm.byteLength, true);
    new Int16Array(wav, 44).set(pcm);
    return new Blob([wav], { type: "audio/wav" });
  } finally {
    await context.close();
  }
}
