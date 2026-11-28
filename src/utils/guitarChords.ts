import type { GuitarVoicing } from '../types/harmony';

const CHROMATIC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const CHROMATIC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const NOTE_TO_INDEX: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11,
};

// Standard tuning open string MIDI pitches: E2=40, A2=45, D3=50, G3=55, B3=59, E4=64
export const STANDARD_STRING_MIDI = [40, 45, 50, 55, 59, 64] as const;
export const STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e'] as const;

export function parseChordSymbol(chordSymbol: string): {
  root: string;
  quality: string;
  bass: string | null;
} | null {
  const trimmed = chordSymbol.trim();
  if (!trimmed || trimmed === 'N.C.' || trimmed === 'NC' || trimmed === '—') {
    return null;
  }
  const [mainPart, bassPart] = trimmed.split('/');
  const match = mainPart.match(/^([A-G])([#b]?)(.*)$/);
  if (!match) return null;
  const root = `${match[1]}${match[2]}`;
  const quality = match[3] || '';
  const bass = bassPart ? bassPart.trim() : null;
  return { root, quality, bass };
}

export function transposeNote(note: string, semitones: number, preferFlat = false): string {
  const idx = NOTE_TO_INDEX[note];
  if (idx === undefined) return note;
  const next = ((idx + semitones) % 12 + 12) % 12;
  const useFlat = preferFlat || note.includes('b');
  return useFlat ? CHROMATIC_FLAT[next] : CHROMATIC_SHARP[next];
}

export function transposeChord(chordSymbol: string, semitones: number, preferFlat = false): string {
  if (semitones === 0) return chordSymbol;
  const parsed = parseChordSymbol(chordSymbol);
  if (!parsed) return chordSymbol;
  const newRoot = transposeNote(parsed.root, semitones, preferFlat);
  const newBass = parsed.bass ? `/${transposeNote(parsed.bass, semitones, preferFlat)}` : '';
  return `${newRoot}${parsed.quality}${newBass}`;
}

export function transposeKeyName(keyName: string, semitones: number): string {
  if (semitones === 0) return keyName;
  const match = keyName.trim().match(/^([A-G][#b]?)\s*(.*)$/);
  if (!match) return keyName;
  const newRoot = transposeNote(match[1], semitones, match[1].includes('b'));
  return match[2] ? `${newRoot} ${match[2]}` : newRoot;
}

/**
 * Given a sounding chord and capo fret, returns the fingered chord shape name.
 * Example: Sounding A major with Capo 2 -> G shape!
 */
export function getCapoShapeChord(soundingChord: string, capoFret: number): string {
  if (capoFret === 0) return soundingChord;
  return transposeChord(soundingChord, -capoFret, false);
}

const QUALITY_INTERVALS: Array<[RegExp, number[]]> = [
  [/^(maj9|M9)$/, [0, 4, 7, 11, 2]],
  [/^(maj7|M7|Δ7?)$/, [0, 4, 7, 11]],
  [/^(m9|min9)$/, [0, 3, 7, 10, 2]],
  [/^(m7b5|ø7?)$/, [0, 3, 6, 10]],
  [/^(m7|min7|-7)$/, [0, 3, 7, 10]],
  [/^(m6|min6)$/, [0, 3, 7, 9]],
  [/^(madd9)$/, [0, 3, 7, 2]],
  [/^(m|min|-)$/, [0, 3, 7]],
  [/^(dim7|o7)$/, [0, 3, 6, 9]],
  [/^(dim|o)$/, [0, 3, 6]],
  [/^(aug|\+)$/, [0, 4, 8]],
  [/^(7sus4|9sus4)$/, [0, 5, 7, 10]],
  [/^(sus4|sus)$/, [0, 5, 7]],
  [/^(sus2)$/, [0, 2, 7]],
  [/^(add9|add2)$/, [0, 4, 7, 2]],
  [/^(9)$/, [0, 4, 7, 10, 2]],
  [/^(7)$/, [0, 4, 7, 10]],
  [/^(6)$/, [0, 4, 7, 9]],
  [/^(5)$/, [0, 7]],
];

export function getChordToneIntervals(quality: string): number[] {
  const q = quality.trim();
  if (!q) return [0, 4, 7];
  for (const [pattern, intervals] of QUALITY_INTERVALS) {
    if (pattern.test(q)) return intervals;
  }
  if (q.startsWith('m') && !q.startsWith('maj')) {
    return q.includes('7') ? [0, 3, 7, 10] : [0, 3, 7];
  }
  if (q.includes('7')) return [0, 4, 7, 10];
  return [0, 4, 7];
}

export function getChordNotes(chordSymbol: string): string[] {
  const parsed = parseChordSymbol(chordSymbol);
  if (!parsed) return [];
  const rootIdx = NOTE_TO_INDEX[parsed.root];
  if (rootIdx === undefined) return [];
  const preferFlat = parsed.root.includes('b') || parsed.root === 'F';
  const table = preferFlat ? CHROMATIC_FLAT : CHROMATIC_SHARP;
  const intervals = getChordToneIntervals(parsed.quality);
  const notes = intervals.map((i) => table[(rootIdx + i) % 12]);
  if (parsed.bass && NOTE_TO_INDEX[parsed.bass] !== undefined) {
    const bassNormalized = table[NOTE_TO_INDEX[parsed.bass]];
    if (!notes.includes(bassNormalized)) {
      return [bassNormalized, ...notes];
    }
  }
  return notes;
}

// Curated canonical open & standard guitar voicings for instant idiomatic fingerings
const CURATED_VOICINGS: Record<string, GuitarVoicing[]> = {
  C: [
    { label: 'Open C', frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], baseFret: 1 },
    { label: 'Barre 3rd (A-shape)', frets: [-1, 3, 5, 5, 5, 3], fingers: [0, 1, 2, 3, 4, 1], baseFret: 3, barre: { fret: 3, fromString: 1, toString: 5 } },
  ],
  Cmaj7: [
    { label: 'Open Cmaj7', frets: [-1, 3, 2, 0, 0, 0], fingers: [0, 3, 2, 0, 0, 0], baseFret: 1 },
    { label: 'Barre 3rd', frets: [-1, 3, 5, 4, 5, 3], fingers: [0, 1, 3, 2, 4, 1], baseFret: 3, barre: { fret: 3, fromString: 1, toString: 5 } },
  ],
  Cadd9: [
    { label: 'Open Cadd9', frets: [-1, 3, 2, 0, 3, 3], fingers: [0, 2, 1, 0, 3, 4], baseFret: 1 },
    { label: 'Open Cadd9 (Light)', frets: [-1, 3, 2, 0, 3, 0], fingers: [0, 2, 1, 0, 3, 0], baseFret: 1 },
  ],
  'C/G': [
    { label: 'Open C/G', frets: [3, 3, 2, 0, 1, 0], fingers: [3, 4, 2, 0, 1, 0], baseFret: 1 },
  ],
  D: [
    { label: 'Open D', frets: [-1, -1, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2], baseFret: 1 },
    { label: 'Barre 5th (A-shape)', frets: [-1, 5, 7, 7, 7, 5], fingers: [0, 1, 2, 3, 4, 1], baseFret: 5, barre: { fret: 5, fromString: 1, toString: 5 } },
  ],
  Dm: [
    { label: 'Open Dm', frets: [-1, -1, 0, 2, 3, 1], fingers: [0, 0, 0, 2, 3, 1], baseFret: 1 },
    { label: 'Barre 5th (Am-shape)', frets: [-1, 5, 7, 7, 6, 5], fingers: [0, 1, 3, 4, 2, 1], baseFret: 5, barre: { fret: 5, fromString: 1, toString: 5 } },
  ],
  Dm7: [
    { label: 'Open Dm7', frets: [-1, -1, 0, 2, 1, 1], fingers: [0, 0, 0, 2, 1, 1], baseFret: 1, barre: { fret: 1, fromString: 4, toString: 5 } },
    { label: 'Barre 5th', frets: [-1, 5, 7, 5, 6, 5], fingers: [0, 1, 3, 1, 2, 1], baseFret: 5, barre: { fret: 5, fromString: 1, toString: 5 } },
  ],
  D7: [
    { label: 'Open D7', frets: [-1, -1, 0, 2, 1, 2], fingers: [0, 0, 0, 2, 1, 3], baseFret: 1 },
  ],
  Dsus4: [
    { label: 'Open Dsus4', frets: [-1, -1, 0, 2, 3, 3], fingers: [0, 0, 0, 1, 2, 3], baseFret: 1 },
  ],
  Dsus2: [
    { label: 'Open Dsus2', frets: [-1, -1, 0, 2, 3, 0], fingers: [0, 0, 0, 1, 3, 0], baseFret: 1 },
  ],
  'D/F#': [
    { label: 'Thumb F# Bass', frets: [2, -1, 0, 2, 3, 2], fingers: [1, 0, 0, 2, 4, 3], baseFret: 1 },
    { label: 'Open Top + F#', frets: [2, 0, 0, 2, 3, 0], fingers: [1, 0, 0, 2, 3, 0], baseFret: 1 },
  ],
  E: [
    { label: 'Open E', frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0], baseFret: 1 },
  ],
  Em: [
    { label: 'Open Em', frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0], baseFret: 1 },
    { label: 'Barre 7th (Am-shape)', frets: [-1, 7, 9, 9, 8, 7], fingers: [0, 1, 3, 4, 2, 1], baseFret: 7, barre: { fret: 7, fromString: 1, toString: 5 } },
  ],
  Em7: [
    { label: 'Open Em7 (4-finger)', frets: [0, 2, 2, 0, 3, 3], fingers: [0, 1, 2, 0, 3, 4], baseFret: 1 },
    { label: 'Open Em7 (2-finger)', frets: [0, 2, 0, 0, 0, 0], fingers: [0, 2, 0, 0, 0, 0], baseFret: 1 },
  ],
  E7: [
    { label: 'Open E7', frets: [0, 2, 0, 1, 0, 0], fingers: [0, 2, 0, 1, 0, 0], baseFret: 1 },
  ],
  F: [
    { label: 'Barre 1st (E-shape)', frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], baseFret: 1, barre: { fret: 1, fromString: 0, toString: 5 } },
    { label: 'Compact F', frets: [-1, -1, 3, 2, 1, 1], fingers: [0, 0, 3, 2, 1, 1], baseFret: 1, barre: { fret: 1, fromString: 4, toString: 5 } },
  ],
  Fmaj7: [
    { label: 'Open Fmaj7', frets: [-1, -1, 3, 2, 1, 0], fingers: [0, 0, 3, 2, 1, 0], baseFret: 1 },
    { label: 'Full Fmaj7/C', frets: [-1, 3, 3, 2, 1, 0], fingers: [0, 3, 4, 2, 1, 0], baseFret: 1 },
  ],
  G: [
    { label: 'Open G (4-finger)', frets: [3, 2, 0, 0, 3, 3], fingers: [2, 1, 0, 0, 3, 4], baseFret: 1 },
    { label: 'Open G (Classic)', frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 3], baseFret: 1 },
    { label: 'Barre 3rd (E-shape)', frets: [3, 5, 5, 4, 3, 3], fingers: [1, 3, 4, 2, 1, 1], baseFret: 3, barre: { fret: 3, fromString: 0, toString: 5 } },
  ],
  Gmaj7: [
    { label: 'Open Gmaj7', frets: [3, 2, 0, 0, 0, 2], fingers: [3, 2, 0, 0, 0, 1], baseFret: 1 },
    { label: 'Jazz Gmaj7 (3rd fr)', frets: [3, -1, 4, 4, 3, -1], fingers: [1, 0, 3, 4, 2, 0], baseFret: 3 },
  ],
  G7: [
    { label: 'Open G7', frets: [3, 2, 0, 0, 0, 1], fingers: [3, 2, 0, 0, 0, 1], baseFret: 1 },
  ],
  'G/B': [
    { label: 'Open G/B', frets: [-1, 2, 0, 0, 3, 3], fingers: [0, 1, 0, 0, 3, 4], baseFret: 1 },
  ],
  A: [
    { label: 'Open A', frets: [-1, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0], baseFret: 1 },
    { label: 'Barre 5th (E-shape)', frets: [5, 7, 7, 6, 5, 5], fingers: [1, 3, 4, 2, 1, 1], baseFret: 5, barre: { fret: 5, fromString: 0, toString: 5 } },
  ],
  Am: [
    { label: 'Open Am', frets: [-1, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0], baseFret: 1 },
    { label: 'Barre 5th (Em-shape)', frets: [5, 7, 7, 5, 5, 5], fingers: [1, 3, 4, 1, 1, 1], baseFret: 5, barre: { fret: 5, fromString: 0, toString: 5 } },
  ],
  Am7: [
    { label: 'Open Am7', frets: [-1, 0, 2, 0, 1, 0], fingers: [0, 0, 2, 0, 1, 0], baseFret: 1 },
    { label: 'Barre 5th', frets: [5, 7, 5, 5, 5, 5], fingers: [1, 3, 1, 1, 1, 1], baseFret: 5, barre: { fret: 5, fromString: 0, toString: 5 } },
  ],
  A7: [
    { label: 'Open A7', frets: [-1, 0, 2, 0, 2, 0], fingers: [0, 0, 2, 0, 3, 0], baseFret: 1 },
  ],
  Asus4: [
    { label: 'Open Asus4', frets: [-1, 0, 2, 2, 3, 0], fingers: [0, 0, 1, 2, 3, 0], baseFret: 1 },
  ],
  Asus2: [
    { label: 'Open Asus2', frets: [-1, 0, 2, 2, 0, 0], fingers: [0, 0, 1, 2, 0, 0], baseFret: 1 },
  ],
  B: [
    { label: 'Barre 2nd (A-shape)', frets: [-1, 2, 4, 4, 4, 2], fingers: [0, 1, 2, 3, 4, 1], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
  ],
  Bm: [
    { label: 'Barre 2nd (Am-shape)', frets: [-1, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
    { label: 'Easy Bm7 (Open)', frets: [-1, 2, 0, 2, 3, 2], fingers: [0, 1, 0, 2, 4, 3], baseFret: 1 },
  ],
  Bm7: [
    { label: 'Barre 2nd (Bm7)', frets: [-1, 2, 4, 2, 3, 2], fingers: [0, 1, 3, 1, 2, 1], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
    { label: 'Open Bm7', frets: [-1, 2, 0, 2, 0, 2], fingers: [0, 1, 0, 2, 0, 3], baseFret: 1 },
  ],
  B7: [
    { label: 'Open B7', frets: [-1, 2, 1, 2, 0, 2], fingers: [0, 2, 1, 3, 0, 4], baseFret: 1 },
    { label: 'Barre 2nd (A7-shape)', frets: [-1, 2, 4, 2, 4, 2], fingers: [0, 1, 3, 1, 4, 1], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
  ],
  Bsus4: [
    { label: 'Barre 2nd (Bsus4)', frets: [-1, 2, 4, 4, 5, 2], fingers: [0, 1, 2, 3, 4, 1], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
    { label: 'Open Top Bsus4', frets: [-1, 2, 4, 4, 0, 0], fingers: [0, 1, 3, 4, 0, 0], baseFret: 1 },
  ],
  Bsus: [
    { label: 'Barre 2nd (Bsus4)', frets: [-1, 2, 4, 4, 5, 2], fingers: [0, 1, 2, 3, 4, 1], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
    { label: 'Open Top Bsus4', frets: [-1, 2, 4, 4, 0, 0], fingers: [0, 1, 3, 4, 0, 0], baseFret: 1 },
  ],
};

// Moveable templates anchored to root fret F (where E-shape root on 6th string is pitch E=4, A-shape root on 5th string is pitch A=9)
function buildMoveableEShape(rootIdx: number, quality: string): GuitarVoicing | null {
  const fret = ((rootIdx - 4) % 12 + 12) % 12;
  const f = fret === 0 ? 12 : fret;
  const q = quality.trim();
  const baseFret = f;

  if (q === '' || q === 'maj') {
    return {
      label: `Barre ${f}fr (E-shape)`,
      frets: [f, f + 2, f + 2, f + 1, f, f],
      fingers: [1, 3, 4, 2, 1, 1],
      baseFret,
      barre: { fret: f, fromString: 0, toString: 5 },
    };
  }
  if (q === 'm' || q === 'min') {
    return {
      label: `Barre ${f}fr (Em-shape)`,
      frets: [f, f + 2, f + 2, f, f, f],
      fingers: [1, 3, 4, 1, 1, 1],
      baseFret,
      barre: { fret: f, fromString: 0, toString: 5 },
    };
  }
  if (q === '7') {
    return {
      label: `Barre ${f}fr (E7-shape)`,
      frets: [f, f + 2, f, f + 1, f, f],
      fingers: [1, 3, 1, 2, 1, 1],
      baseFret,
      barre: { fret: f, fromString: 0, toString: 5 },
    };
  }
  if (q === 'm7' || q === 'min7') {
    return {
      label: `Barre ${f}fr (Em7-shape)`,
      frets: [f, f + 2, f, f, f, f],
      fingers: [1, 3, 1, 1, 1, 1],
      baseFret,
      barre: { fret: f, fromString: 0, toString: 5 },
    };
  }
  if (q === 'maj7' || q === 'M7') {
    return {
      label: `Shell ${f}fr (Maj7)`,
      frets: [f, -1, f + 1, f + 1, f, -1],
      fingers: [1, 0, 3, 4, 2, 0],
      baseFret,
    };
  }
  if (q === 'm7b5') {
    return {
      label: `Half-Dim ${f}fr`,
      frets: [f, -1, f, f, f - 1, -1],
      fingers: [2, 0, 3, 4, 1, 0],
      baseFret: Math.max(1, f - 1),
    };
  }
  if (q === 'dim7' || q === 'dim') {
    return {
      label: `Dim ${f}fr`,
      frets: [f, -1, f - 1, f, f - 1, -1],
      fingers: [2, 0, 1, 3, 1, 0],
      baseFret: Math.max(1, f - 1),
    };
  }
  if (q === 'sus4') {
    return {
      label: `Barre ${f}fr (Sus4)`,
      frets: [f, f + 2, f + 2, f + 2, f, f],
      fingers: [1, 2, 3, 4, 1, 1],
      baseFret,
      barre: { fret: f, fromString: 0, toString: 5 },
    };
  }
  if (q === '5') {
    return {
      label: `Power ${f}fr`,
      frets: [f, f + 2, f + 2, -1, -1, -1],
      fingers: [1, 3, 4, 0, 0, 0],
      baseFret,
    };
  }
  return null;
}

function buildMoveableAShape(rootIdx: number, quality: string): GuitarVoicing | null {
  const fret = ((rootIdx - 9) % 12 + 12) % 12;
  const f = fret === 0 ? 12 : fret;
  const q = quality.trim();
  const baseFret = f;

  if (q === '' || q === 'maj') {
    return {
      label: `Barre ${f}fr (A-shape)`,
      frets: [-1, f, f + 2, f + 2, f + 2, f],
      fingers: [0, 1, 2, 3, 4, 1],
      baseFret,
      barre: { fret: f, fromString: 1, toString: 5 },
    };
  }
  if (q === 'm' || q === 'min') {
    return {
      label: `Barre ${f}fr (Am-shape)`,
      frets: [-1, f, f + 2, f + 2, f + 1, f],
      fingers: [0, 1, 3, 4, 2, 1],
      baseFret,
      barre: { fret: f, fromString: 1, toString: 5 },
    };
  }
  if (q === '7') {
    return {
      label: `Barre ${f}fr (A7-shape)`,
      frets: [-1, f, f + 2, f, f + 2, f],
      fingers: [0, 1, 3, 1, 4, 1],
      baseFret,
      barre: { fret: f, fromString: 1, toString: 5 },
    };
  }
  if (q === 'm7' || q === 'min7') {
    return {
      label: `Barre ${f}fr (Am7-shape)`,
      frets: [-1, f, f + 2, f, f + 1, f],
      fingers: [0, 1, 3, 1, 2, 1],
      baseFret,
      barre: { fret: f, fromString: 1, toString: 5 },
    };
  }
  if (q === 'maj7' || q === 'M7') {
    return {
      label: `Barre ${f}fr (Amaj7)`,
      frets: [-1, f, f + 2, f + 1, f + 2, f],
      fingers: [0, 1, 3, 2, 4, 1],
      baseFret,
      barre: { fret: f, fromString: 1, toString: 5 },
    };
  }
  if (q === 'add9') {
    return {
      label: `Spread ${f}fr (Add9)`,
      frets: [-1, f, f + 2, f + 4, f + 2, -1],
      fingers: [0, 1, 2, 4, 3, 0],
      baseFret,
    };
  }
  if (q === '9') {
    return {
      label: `Jazz ${f}fr (Dom9)`,
      frets: [-1, f, f - 1, f, f, -1],
      fingers: [0, 2, 1, 3, 4, 0],
      baseFret: Math.max(1, f - 1),
    };
  }
  if (q === 'm9') {
    return {
      label: `Jazz ${f}fr (m9)`,
      frets: [-1, f, f - 2, f, f, -1],
      fingers: [0, 2, 1, 3, 4, 0],
      baseFret: Math.max(1, f - 2),
    };
  }
  if (q === 'm7b5') {
    return {
      label: `Half-Dim ${f}fr (A-root)`,
      frets: [-1, f, f + 1, f, f + 1, -1],
      fingers: [0, 1, 3, 2, 4, 0],
      baseFret,
    };
  }
  if (q === '5') {
    return {
      label: `Power ${f}fr`,
      frets: [-1, f, f + 2, f + 2, -1, -1],
      fingers: [0, 1, 3, 4, 0, 0],
      baseFret,
    };
  }
  return null;
}

const ENHARMONIC_EQUIV: Record<string, string> = {
  'C#': 'Db',
  Db: 'C#',
  'D#': 'Eb',
  Eb: 'D#',
  'F#': 'Gb',
  Gb: 'F#',
  'G#': 'Ab',
  Ab: 'G#',
  'A#': 'Bb',
  Bb: 'A#',
};

export function getGuitarVoicings(chordSymbol: string): GuitarVoicing[] {
  const parsed = parseChordSymbol(chordSymbol);
  if (!parsed) return [];

  const results: GuitarVoicing[] = [];
  const exact = CURATED_VOICINGS[chordSymbol];
  if (exact) {
    results.push(...exact);
  }

  // Check enharmonic key in curated dictionary
  const altRoot = ENHARMONIC_EQUIV[parsed.root];
  if (altRoot) {
    const altBass = parsed.bass ? `/${ENHARMONIC_EQUIV[parsed.bass] || parsed.bass}` : '';
    const altKey = `${altRoot}${parsed.quality}${altBass}`;
    const altCurated = CURATED_VOICINGS[altKey];
    if (altCurated && results.length === 0) {
      results.push(...altCurated);
    }
  }

  // Add moveable E-shape and A-shape voicings
  const rootIdx = NOTE_TO_INDEX[parsed.root];
  if (rootIdx !== undefined) {
    const eShape = buildMoveableEShape(rootIdx, parsed.quality);
    const aShape = buildMoveableAShape(rootIdx, parsed.quality);

    // If it's a slash chord not in curated list, adjust bass string if possible or fall back to triad voicings
    if (aShape && !results.some((r) => r.frets.join(',') === aShape.frets.join(','))) {
      results.push(aShape);
    }
    if (eShape && !results.some((r) => r.frets.join(',') === eShape.frets.join(','))) {
      results.push(eShape);
    }

    // Fallback to plain triad if complex extension wasn't matched
    if (results.length === 0) {
      const baseQuality = parsed.quality.startsWith('m') && !parsed.quality.startsWith('maj') ? 'm' : '';
      const fallbackE = buildMoveableEShape(rootIdx, baseQuality);
      const fallbackA = buildMoveableAShape(rootIdx, baseQuality);
      if (fallbackE) results.push(fallbackE);
      if (fallbackA) results.push(fallbackA);
    }
  }

  return results;
}
