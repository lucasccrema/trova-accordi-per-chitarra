const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export interface AcousticSegment {
  startTime: number;
  endTime: number;
  dspChord: string;
  bassNote: string;
  topNotes: string[];
  runnerUpChord: string;
}

export interface AcousticAnalysisHint {
  estimatedKey: string;
  alternateKeys: string[];
  estimatedBpm: number;
  tuningOffsetCents: number;
  segments: AcousticSegment[];
}

// Krumhansl-Schmuckler key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

interface ChordTemplate {
  suffix: string;
  intervals: number[];
  complexityPenalty: number;
}

const CHORD_TEMPLATES: ChordTemplate[] = [
  { suffix: '', intervals: [0, 4, 7], complexityPenalty: 0.0 },
  { suffix: 'm', intervals: [0, 3, 7], complexityPenalty: 0.0 },
  { suffix: 'maj7', intervals: [0, 4, 7, 11], complexityPenalty: 0.025 },
  { suffix: '7', intervals: [0, 4, 7, 10], complexityPenalty: 0.025 },
  { suffix: 'm7', intervals: [0, 3, 7, 10], complexityPenalty: 0.025 },
  { suffix: 'sus4', intervals: [0, 5, 7], complexityPenalty: 0.03 },
  { suffix: 'sus2', intervals: [0, 2, 7], complexityPenalty: 0.04 },
  { suffix: 'm7b5', intervals: [0, 3, 6, 10], complexityPenalty: 0.05 },
  { suffix: 'dim', intervals: [0, 3, 6], complexityPenalty: 0.05 },
];

// Fast in-place radix-2 Cooley-Tukey FFT
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angle = (-2 * Math.PI) / size;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const tRe = wRe * re[oddIdx] - wIm * im[oddIdx];
        const tIm = wRe * im[oddIdx] + wIm * re[oddIdx];
        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

function normalizeVec12(v: Float64Array): Float64Array {
  let sumSq = 0;
  for (let i = 0; i < 12; i++) sumSq += v[i] * v[i];
  const norm = Math.sqrt(sumSq);
  const out = new Float64Array(12);
  if (norm > 1e-9) {
    for (let i = 0; i < 12; i++) out[i] = v[i] / norm;
  }
  return out;
}

function pearsonCorrelation(a: Float64Array, b: number[]): number {
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < 12; i++) {
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= 12;
  meanB /= 12;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-9 ? num / den : 0;
}

function estimateKeyFromGlobalChroma(globalChroma: Float64Array): {
  estimatedKey: string;
  alternateKeys: string[];
} {
  const candidates: Array<{ key: string; score: number }> = [];
  for (let root = 0; root < 12; root++) {
    const rotated = new Float64Array(12);
    for (let i = 0; i < 12; i++) {
      rotated[i] = globalChroma[(root + i) % 12];
    }
    candidates.push({
      key: `${PITCH_NAMES[root]} Major`,
      score: pearsonCorrelation(rotated, MAJOR_PROFILE),
    });
    candidates.push({
      key: `${PITCH_NAMES[root]} Minor`,
      score: pearsonCorrelation(rotated, MINOR_PROFILE),
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  return {
    estimatedKey: candidates[0]?.key || 'C Major',
    alternateKeys: candidates.slice(1, 4).map((c) => c.key),
  };
}

function estimateBpmFromFlux(flux: number[], hopSec: number): number {
  if (flux.length < 16) return 120;
  const minBpm = 65;
  const maxBpm = 175;
  let bestBpm = 120;
  let bestScore = -1;

  for (let bpm = minBpm; bpm <= maxBpm; bpm += 1) {
    const lagFrames = 60 / bpm / hopSec;
    let score = 0;
    let count = 0;
    for (let i = 0; i < flux.length; i++) {
      const j = Math.round(i + lagFrames);
      if (j < flux.length) {
        score += flux[i] * flux[j];
        count++;
      }
    }
    const avg = count > 0 ? score / count : 0;
    if (avg > bestScore) {
      bestScore = avg;
      bestBpm = bpm;
    }
  }
  return bestBpm;
}

/**
 * Computes a dual-band (Bass + Harmonic Mid) chromagram and Viterbi-smoothed chord sequence
 * directly from the decoded audio PCM buffer.
 */
export function analyzeHarmonyDsp(audioBuffer: AudioBuffer): AcousticAnalysisHint {
  const origRate = audioBuffer.sampleRate;
  const numChannels = audioBuffer.numberOfChannels;
  const origLen = audioBuffer.length;

  // Mix down to mono and decimate to ~11025 Hz for crisp 4096-point bass+mid FFT resolution
  const targetRate = 11025;
  const decimate = Math.max(1, Math.round(origRate / targetRate));
  const effectiveRate = origRate / decimate;
  const monoLen = Math.floor(origLen / decimate);
  const mono = new Float32Array(monoLen);

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = numChannels > 1 ? audioBuffer.getChannelData(1) : null;

  for (let i = 0; i < monoLen; i++) {
    const start = i * decimate;
    let sum = 0;
    for (let k = 0; k < decimate; k++) {
      const s = ch1 ? 0.5 * (ch0[start + k] + ch1[start + k]) : ch0[start + k];
      sum += s;
    }
    mono[i] = sum / decimate;
  }

  const fftSize = 4096;
  const hopSize = Math.round(effectiveRate * 0.2); // 0.20s frame resolution
  const hopSec = hopSize / effectiveRate;

  // Precompute Hann window
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const numFrames = Math.max(1, Math.floor((monoLen - fftSize) / hopSize) + 1);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  const midChromas: Float64Array[] = [];
  const bassChromas: Float64Array[] = [];
  const frameEnergies: number[] = [];
  const spectralFlux: number[] = [];
  let prevMags: Float32Array | null = null;
  const globalChroma = new Float64Array(12);

  // Quick tuning check over sample frames
  const centsCandidates = [-35, -18, 0, 18, 35];
  let bestCents = 0;
  let bestTuningSharpness = -1;
  const sampleStep = Math.max(1, Math.floor(numFrames / 12));

  for (const cents of centsCandidates) {
    let sharpness = 0;
    const refA4 = 440 * Math.pow(2, cents / 1200);
    for (let f = 0; f < numFrames; f += sampleStep) {
      const offset = f * hopSize;
      for (let i = 0; i < fftSize; i++) {
        re[i] = (mono[offset + i] || 0) * hann[i];
        im[i] = 0;
      }
      fft(re, im);
      const minBin = Math.floor((110 * fftSize) / effectiveRate);
      const maxBin = Math.min(fftSize / 2 - 1, Math.ceil((1200 * fftSize) / effectiveRate));
      for (let b = minBin; b <= maxBin; b++) {
        const freq = (b * effectiveRate) / fftSize;
        const midiFloat = 69 + 12 * Math.log2(freq / refA4);
        const distFromSemi = Math.abs(midiFloat - Math.round(midiFloat));
        const mag = Math.hypot(re[b], im[b]);
        if (distFromSemi < 0.22) {
          sharpness += mag * (1 - distFromSemi * 4);
        }
      }
    }
    if (sharpness > bestTuningSharpness) {
      bestTuningSharpness = sharpness;
      bestCents = cents;
    }
  }

  const refA4 = 440 * Math.pow(2, bestCents / 1200);
  const minBassBin = Math.max(2, Math.floor((42 * fftSize) / effectiveRate));
  const maxBassBin = Math.ceil((165 * fftSize) / effectiveRate);
  const minMidBin = Math.floor((80 * fftSize) / effectiveRate);
  const maxMidBin = Math.min(fftSize / 2 - 1, Math.ceil((1350 * fftSize) / effectiveRate));

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    let energy = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[offset + i] || 0;
      energy += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    frameEnergies.push(Math.sqrt(energy / fftSize));

    fft(re, im);

    const bassVec = new Float64Array(12);
    const midVec = new Float64Array(12);
    const mags = new Float32Array(maxMidBin + 1);
    let flux = 0;

    for (let b = minBassBin; b <= maxMidBin; b++) {
      const mag = Math.hypot(re[b], im[b]);
      mags[b] = mag;
      if (prevMags) {
        const diff = mag - prevMags[b];
        if (diff > 0) flux += diff;
      }

      const compressed = Math.log1p(mag * 4.5);
      const freq = (b * effectiveRate) / fftSize;
      const midiFloat = 69 + 12 * Math.log2(freq / refA4);
      const nearestMidi = Math.round(midiFloat);
      const centsErr = Math.abs(midiFloat - nearestMidi);
      if (centsErr > 0.42) continue;

      const weight = Math.cos((centsErr / 0.42) * (Math.PI / 2));
      const pitchClass = ((nearestMidi % 12) + 12) % 12;

      if (b >= minBassBin && b <= maxBassBin) {
        // Favor lower bass fundamentals (E1-D3) over upper-bass thirds/fifths
        const lowEmphasis = 140 / Math.max(55, freq);
        bassVec[pitchClass] += compressed * compressed * weight * lowEmphasis;
      }
      if (b >= minMidBin && b <= maxMidBin) {
        // Attenuate upper-octave overtones (> 550 Hz) so 3rd/5th harmonics don't overshadow chord tones
        const harmonicDamping = 1 / (1 + Math.pow(freq / 520, 1.4));
        midVec[pitchClass] += compressed * weight * harmonicDamping;
      }
    }

    prevMags = mags;
    spectralFlux.push(flux);

    const normBass = normalizeVec12(bassVec);
    const normMid = normalizeVec12(midVec);
    bassChromas.push(normBass);
    midChromas.push(normMid);

    for (let p = 0; p < 12; p++) {
      globalChroma[p] += normMid[p] * 0.75 + normBass[p] * 0.25;
    }
  }

  // Build all candidate chord states (12 roots * templates)
  interface ChordState {
    name: string;
    root: number;
    templateVec: Float64Array;
    penalty: number;
  }

  const states: ChordState[] = [];
  for (let root = 0; root < 12; root++) {
    for (const tpl of CHORD_TEMPLATES) {
      const raw = new Float64Array(12);
      for (let idx = 0; idx < tpl.intervals.length; idx++) {
        const pc = (root + tpl.intervals[idx]) % 12;
        // Root and 3rd carry slightly stronger harmonic weight than 5th/7th
        raw[pc] = idx === 0 ? 1.15 : idx === 1 ? 1.05 : 0.9;
      }
      states.push({
        name: `${PITCH_NAMES[root]}${tpl.suffix}`,
        root,
        templateVec: normalizeVec12(raw),
        penalty: tpl.complexityPenalty,
      });
    }
  }

  const numStates = states.length;
  const frameScores: Float64Array[] = [];
  const maxEnergy = frameEnergies.reduce((m, e) => Math.max(m, e), 1e-6);

  for (let f = 0; f < numFrames; f++) {
    const scores = new Float64Array(numStates);
    const isSilent = frameEnergies[f] < maxEnergy * 0.03;
    if (isSilent) {
      frameScores.push(scores);
      continue;
    }

    // Smooth over 3 adjacent frames for harmonic stability
    const midAvg = new Float64Array(12);
    const bassAvg = new Float64Array(12);
    let count = 0;
    for (let k = Math.max(0, f - 1); k <= Math.min(numFrames - 1, f + 1); k++) {
      for (let p = 0; p < 12; p++) {
        midAvg[p] += midChromas[k][p];
        bassAvg[p] += bassChromas[k][p];
      }
      count++;
    }
    for (let p = 0; p < 12; p++) {
      midAvg[p] /= count;
      bassAvg[p] /= count;
    }

    const combined = new Float64Array(12);
    for (let p = 0; p < 12; p++) {
      combined[p] = midAvg[p] * 0.72 + bassAvg[p] * 0.28;
    }
    const normCombined = normalizeVec12(combined);

    for (let s = 0; s < numStates; s++) {
      const st = states[s];
      let dot = 0;
      for (let p = 0; p < 12; p++) {
        dot += normCombined[p] * st.templateVec[p];
      }
      const bassMatch = bassAvg[st.root] * 0.34;
      scores[s] = dot + bassMatch - st.penalty;
    }
    frameScores.push(scores);
  }

  // Viterbi decoding to eliminate frame-to-frame flicker while keeping real chord transitions
  const stayBonus = 0.28;
  const dpPrev = new Float64Array(numStates);
  const dpCurr = new Float64Array(numStates);
  const backPtr: Int16Array[] = [];

  for (let s = 0; s < numStates; s++) {
    dpPrev[s] = frameScores[0][s];
  }

  for (let f = 1; f < numFrames; f++) {
    const ptr = new Int16Array(numStates);
    let bestPrevIdx = 0;
    let bestPrevVal = dpPrev[0];
    for (let s = 1; s < numStates; s++) {
      if (dpPrev[s] > bestPrevVal) {
        bestPrevVal = dpPrev[s];
        bestPrevIdx = s;
      }
    }

    for (let s = 0; s < numStates; s++) {
      const stayVal = dpPrev[s] + stayBonus;
      if (stayVal >= bestPrevVal) {
        dpCurr[s] = stayVal + frameScores[f][s];
        ptr[s] = s;
      } else {
        dpCurr[s] = bestPrevVal + frameScores[f][s];
        ptr[s] = bestPrevIdx;
      }
    }
    dpPrev.set(dpCurr);
    backPtr.push(ptr);
  }

  const bestPath = new Int16Array(numFrames);
  let lastBest = 0;
  for (let s = 1; s < numStates; s++) {
    if (dpPrev[s] > dpPrev[lastBest]) lastBest = s;
  }
  bestPath[numFrames - 1] = lastBest;
  for (let f = numFrames - 2; f >= 0; f--) {
    bestPath[f] = backPtr[f][bestPath[f + 1]];
  }

  // Group contiguous frames into segments
  const totalDuration = audioBuffer.duration;
  const rawSegments: Array<{ startFrame: number; endFrame: number; stateIdx: number }> = [];

  for (let f = 0; f < numFrames; f++) {
    const stIdx = bestPath[f];
    const last = rawSegments[rawSegments.length - 1];
    if (last && last.stateIdx === stIdx) {
      last.endFrame = f;
    } else {
      rawSegments.push({ startFrame: f, endFrame: f, stateIdx: stIdx });
    }
  }

  // Merge ultra-brief (< 0.45s) glitches into previous segment if present
  const mergedSegments: Array<{ startFrame: number; endFrame: number; stateIdx: number }> = [];
  for (const seg of rawSegments) {
    const segDur = (seg.endFrame - seg.startFrame + 1) * hopSec;
    if (segDur < 0.45 && mergedSegments.length > 0) {
      mergedSegments[mergedSegments.length - 1].endFrame = seg.endFrame;
    } else {
      mergedSegments.push({ ...seg });
    }
  }

  const segments: AcousticSegment[] = mergedSegments.map((seg, idx) => {
    const startTime = idx === 0 ? 0 : Number((seg.startFrame * hopSec).toFixed(2));
    const endTime =
      idx === mergedSegments.length - 1
        ? Number(totalDuration.toFixed(2))
        : Number(((seg.endFrame + 1) * hopSec).toFixed(2));

    const segBass = new Float64Array(12);
    const segMid = new Float64Array(12);
    const segAvgScores = new Float64Array(numStates);

    for (let f = seg.startFrame; f <= seg.endFrame; f++) {
      for (let p = 0; p < 12; p++) {
        segBass[p] += bassChromas[f][p];
        segMid[p] += midChromas[f][p];
      }
      for (let s = 0; s < numStates; s++) {
        segAvgScores[s] += frameScores[f][s];
      }
    }

    let bassIdx = 0;
    for (let p = 1; p < 12; p++) {
      if (segBass[p] > segBass[bassIdx]) bassIdx = p;
    }

    const midRanked = Array.from({ length: 12 }, (_, p) => ({
      note: PITCH_NAMES[p],
      energy: segMid[p],
    })).sort((a, b) => b.energy - a.energy);

    // Find top runner-up chord with a different name
    let runnerUpIdx = -1;
    let runnerUpScore = -Infinity;
    for (let s = 0; s < numStates; s++) {
      if (s !== seg.stateIdx && segAvgScores[s] > runnerUpScore) {
        runnerUpScore = segAvgScores[s];
        runnerUpIdx = s;
      }
    }

    const primaryName = states[seg.stateIdx].name;
    const primaryRoot = states[seg.stateIdx].root;
    const detectedBassName = PITCH_NAMES[bassIdx];

    // Annotate slash chord if bass note strongly differs from chord root
    const bassRatio = segBass[primaryRoot] > 1e-6 ? segBass[bassIdx] / segBass[primaryRoot] : 2;
    const dspChord =
      bassIdx !== primaryRoot && bassRatio > 1.35
        ? `${primaryName}/${detectedBassName}`
        : primaryName;

    return {
      startTime,
      endTime: Math.max(startTime + 0.1, endTime),
      dspChord,
      bassNote: detectedBassName,
      topNotes: midRanked.slice(0, 4).map((x) => x.note),
      runnerUpChord: runnerUpIdx >= 0 ? states[runnerUpIdx].name : primaryName,
    };
  });

  const { estimatedKey, alternateKeys } = estimateKeyFromGlobalChroma(globalChroma);
  const estimatedBpm = estimateBpmFromFlux(spectralFlux, hopSec);

  return {
    estimatedKey,
    alternateKeys,
    estimatedBpm,
    tuningOffsetCents: bestCents,
    segments: segments.slice(0, 120),
  };
}
