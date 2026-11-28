import { STANDARD_STRING_MIDI } from './guitarChords';
import { analyzeHarmonyDsp, type AcousticAnalysisHint } from './chordDsp';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Decodes an uploaded MP3/audio file using Web Audio API to extract exact duration,
 * waveform peaks, and a real dual-band FFT chromagram + bass harmonic profile.
 */
export async function decodeAudioFile(
  file: File,
  numBins = 260
): Promise<{ peaks: number[]; durationSeconds: number; acousticHint: AcousticAnalysisHint }> {
  const ctx = getAudioContext();
  const arrayBuffer = await file.arrayBuffer();
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  const channelData = audioBuffer.getChannelData(0);
  const totalSamples = channelData.length;
  const blockSize = Math.max(1, Math.floor(totalSamples / numBins));
  const peaks: number[] = [];

  let maxPeak = 0;
  for (let i = 0; i < numBins; i++) {
    const start = i * blockSize;
    const end = Math.min(totalSamples, start + blockSize);
    let sumSq = 0;
    let peak = 0;
    const step = Math.max(1, Math.floor((end - start) / 64));
    let count = 0;
    for (let j = start; j < end; j += step) {
      const val = Math.abs(channelData[j]);
      if (val > peak) peak = val;
      sumSq += val * val;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const blended = peak * 0.45 + rms * 0.55;
    if (blended > maxPeak) maxPeak = blended;
    peaks.push(blended);
  }

  const normalized = maxPeak > 0 ? peaks.map((p) => Math.max(0.06, p / maxPeak)) : peaks.map(() => 0.1);
  const acousticHint = analyzeHarmonyDsp(audioBuffer);
  return {
    peaks: normalized,
    durationSeconds: audioBuffer.duration,
    acousticHint,
  };
}

function schedulePluckedNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  duration: number,
  velocity = 0.22
) {
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(freq, startTime);

  osc2.type = 'sawtooth';
  osc2.frequency.setValueAtTime(freq * 1.0015, startTime);

  // Warm acoustic string pluck filter sweep
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(4800, freq * 7.5), startTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(380, freq * 1.6), startTime + Math.min(1.1, duration * 0.75));
  filter.Q.setValueAtTime(1.2, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(velocity, startTime + 0.009);
  gain.gain.exponentialRampToValueAtTime(velocity * 0.45, startTime + 0.18);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  const osc2Gain = ctx.createGain();
  osc2Gain.gain.setValueAtTime(0.35, startTime);

  osc1.connect(filter);
  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  filter.connect(gain);
  gain.connect(dest);

  osc1.start(startTime);
  osc2.start(startTime);
  osc1.stop(startTime + duration + 0.05);
  osc2.stop(startTime + duration + 0.05);
}

/**
 * Strums a guitar chord voicing using Web Audio synthesis.
 */
export function strumGuitarChord(
  frets: number[],
  capoFret = 0,
  durationSec = 1.6,
  gainLevel = 0.75
): void {
  const ctx = getAudioContext();
  const master = ctx.createGain();
  master.gain.setValueAtTime(gainLevel, ctx.currentTime);
  master.connect(ctx.destination);

  const now = ctx.currentTime + 0.015;
  let strumIndex = 0;

  frets.forEach((fret, stringIdx) => {
    if (fret < 0) return;
    const midi = STANDARD_STRING_MIDI[stringIdx] + fret + capoFret;
    const freq = midiToFreq(midi);
    const delay = strumIndex * 0.022;
    const velocity = stringIdx < 2 ? 0.16 : 0.12;
    schedulePluckedNote(ctx, master, freq, now + delay, durationSec, velocity);
    strumIndex++;
  });
}

function encodeWavFromAudioBuffer(buffer: AudioBuffer): Blob {
  const numChannels = 1;
  const sampleRate = buffer.sampleRate;
  const samples = buffer.getChannelData(0);
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = samples.length * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Generates a real 16-second acoustic guitar chord progression WAV file (G - D/F# - Em7 - Cadd9 - G - D - C - D)
 * so users can test the full Gemini audio analysis pipeline without needing an MP3 file on disk.
 */
export async function generatePracticeProgressionFile(): Promise<File> {
  const sampleRate = 22050;
  const duration = 16;
  const offline = new OfflineAudioContext(1, sampleRate * duration, sampleRate);
  const master = offline.createGain();
  master.gain.setValueAtTime(0.85, 0);
  master.connect(offline.destination);

  // 8 chords, 2.0 seconds each (120 BPM, 4 beats per chord)
  const progression: number[][] = [
    [3, 2, 0, 0, 3, 3], // G
    [2, -1, 0, 2, 3, 2], // D/F#
    [0, 2, 2, 0, 3, 3], // Em7
    [-1, 3, 2, 0, 3, 3], // Cadd9
    [3, 2, 0, 0, 3, 3], // G
    [-1, -1, 0, 2, 3, 2], // D
    [-1, 3, 2, 0, 1, 0], // C
    [-1, -1, 0, 2, 3, 2], // D
  ];

  progression.forEach((frets, barIdx) => {
    const barStart = barIdx * 2.0;
    // Beat 1: Full down-strum
    let idx = 0;
    frets.forEach((fret, s) => {
      if (fret < 0) return;
      const midi = STANDARD_STRING_MIDI[s] + fret;
      schedulePluckedNote(offline, master, midiToFreq(midi), barStart + idx * 0.018, 1.35, s === 0 || s === 1 ? 0.18 : 0.12);
      idx++;
    });

    // Beat 2.5 & Beat 3.5: Lighter upper-string acoustic strums
    [0.75, 1.25].forEach((offsetSec) => {
      let subIdx = 0;
      frets.slice(2).forEach((fret, relS) => {
        if (fret < 0) return;
        const s = relS + 2;
        const midi = STANDARD_STRING_MIDI[s] + fret;
        schedulePluckedNote(offline, master, midiToFreq(midi), barStart + offsetSec + subIdx * 0.015, 0.75, 0.09);
        subIdx++;
      });
    });
  });

  const rendered = await offline.startRendering();
  const wavBlob = encodeWavFromAudioBuffer(rendered);
  return new File([wavBlob], 'Acoustic_Practice_G_Major_120BPM.wav', { type: 'audio/wav' });
}
