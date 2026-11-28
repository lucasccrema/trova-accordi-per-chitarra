export interface SongSection {
  name: string;
  startTime: number;
  endTime: number;
  harmonicFunction: string;
}

export interface TranscribedChord {
  id: string;
  startTime: number;
  endTime: number;
  chord: string;
  romanNumeral: string;
  bassNote: string;
  quality: string;
  section: string;
  confidence: 'high' | 'medium' | 'low';
  voicingHint: string;
}

export interface TranscriptionResult {
  title: string;
  detectedKey: string;
  mode: string;
  bpm: number;
  timeSignature: string;
  recommendedCapo: number;
  tuning: string;
  strummingPattern: string;
  harmonicSummary: string;
  durationSeconds: number;
  sections: SongSection[];
  chords: TranscribedChord[];
}

export interface GuitarVoicing {
  label: string;
  frets: [number, number, number, number, number, number]; // Low E to High e (-1 = muted, 0 = open)
  fingers: [number, number, number, number, number, number]; // 0 = open/muted, 1..4 = fingers
  baseFret: number;
  barre?: {
    fret: number;
    fromString: number; // 0 (low E) to 5 (high e)
    toString: number;
  };
}
