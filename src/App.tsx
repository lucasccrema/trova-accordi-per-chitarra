import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileAudio,
  Guitar,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { TranscriptionResult, TranscribedChord } from './types/harmony';
import {
  getCapoShapeChord,
  getChordNotes,
  getGuitarVoicings,
  transposeChord,
  transposeKeyName,
} from './utils/guitarChords';
import {
  decodeAudioFile,
  generatePracticeProgressionFile,
  strumGuitarChord,
} from './utils/audioSynth';
import { FretboardDiagram } from './components/FretboardDiagram';
import { formatTime, WaveformTimeline } from './components/WaveformTimeline';
import { ChordSheetView } from './components/ChordSheetView';

const PLAYBACK_RATES = [0.75, 0.85, 1.0, 1.15];

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const rafRef = useRef<number | null>(null);
  const lastAuditionedChordIdRef = useRef<string | null>(null);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [audioDuration, setAudioDuration] = useState<number>(0);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [transcription, setTranscription] = useState<TranscriptionResult | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [auditionChords, setAuditionChords] = useState(false);

  const [transposeSemitones, setTransposeSemitones] = useState(0);
  const [capoFret, setCapoFret] = useState(0);
  const [selectedChordId, setSelectedChordId] = useState<string | null>(null);
  const [selectedVoicingIdx, setSelectedVoicingIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [copiedChart, setCopiedChart] = useState(false);

  // Clean up object URL on unmount or file swap
  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  const handleLoadAndAnalyze = useCallback(async (file: File) => {
    setErrorMessage(null);
    setIsAnalyzing(true);
    setIsPlaying(false);
    setCurrentTime(0);
    setTranscription(null);
    setSelectedChordId(null);
    setTransposeSemitones(0);
    setCapoFret(0);
    setSelectedVoicingIdx(0);
    lastAuditionedChordIdRef.current = null;

    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
    }
    const nextUrl = URL.createObjectURL(file);
    setAudioFile(file);
    setAudioUrl(nextUrl);

    try {
      setAnalysisStep('Decoding waveform & extracting chromagram');
      let decodedDuration = 0;
      let acousticHintJson = '';
      try {
        const decoded = await decodeAudioFile(file, 260);
        setWaveformPeaks(decoded.peaks);
        decodedDuration = decoded.durationSeconds;
        setAudioDuration(decoded.durationSeconds);
        acousticHintJson = JSON.stringify(decoded.acousticHint);
      } catch {
        // Fallback flat waveform if browser codec struggles with an exotic container
        setWaveformPeaks(Array.from({ length: 180 }, () => 0.25));
      }

      setAnalysisStep('Understanding harmony & transcribing guitar chords');
      const formData = new FormData();
      formData.append('audio', file);
      if (decodedDuration > 0) {
        formData.append('durationSeconds', decodedDuration.toFixed(2));
      }
      if (acousticHintJson) {
        formData.append('acousticHint', acousticHintJson);
      }

      const response = await fetch('/api/transcribe', {
        method: 'POST',
        body: formData,
      });

      const contentType = response.headers.get('content-type') || '';
      let result: TranscriptionResult | null = null;

      if (contentType.includes('application/x-ndjson') && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const evt = JSON.parse(trimmed) as {
              type: 'status' | 'ping' | 'result' | 'error';
              message?: string;
              error?: string;
              data?: TranscriptionResult;
            };
            if (evt.type === 'status' && evt.message) {
              setAnalysisStep(evt.message);
            } else if (evt.type === 'error') {
              throw new Error(evt.error || 'Failed to analyze harmony from audio.');
            } else if (evt.type === 'result' && evt.data) {
              result = evt.data;
            }
          }
        }

        if (buffer.trim()) {
          const evt = JSON.parse(buffer.trim()) as {
            type: string;
            error?: string;
            data?: TranscriptionResult;
          };
          if (evt.type === 'error') {
            throw new Error(evt.error || 'Failed to analyze harmony from audio.');
          }
          if (evt.type === 'result' && evt.data) {
            result = evt.data;
          }
        }
      } else {
        const rawText = await response.text();
        if (rawText.trimStart().startsWith('<')) {
          if (response.status === 413) {
            throw new Error(
              'This audio file exceeds the upload proxy limit. Please try an MP3 under 10 MB.'
            );
          }
          if (response.status === 502 || response.status === 504) {
            throw new Error(
              'The server gateway timed out while waiting for analysis. Please click Retry Analysis.'
            );
          }
          throw new Error(
            `Received an unexpected HTML response (HTTP ${response.status}) instead of transcription data. Please click Retry Analysis.`
          );
        }
        const payload = JSON.parse(rawText || '{}') as TranscriptionResult & { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || 'Failed to analyze harmony from audio.');
        }
        result = payload;
      }

      if (!result) {
        throw new Error('Analysis stream ended without transcription data. Please click Retry Analysis.');
      }

      setTranscription(result);
      setCapoFret(result.recommendedCapo || 0);
      if (result.durationSeconds > 0 && decodedDuration === 0) {
        setAudioDuration(result.durationSeconds);
      }
      if (result.chords.length > 0) {
        setSelectedChordId(result.chords[0].id);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to transcribe audio file.';
      setErrorMessage(msg);
    } finally {
      setIsAnalyzing(false);
      setAnalysisStep('');
    }
  }, [audioUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleLoadAndAnalyze(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleLoadAndAnalyze(file);
    }
  };

  const handlePracticeSample = async () => {
    try {
      setIsAnalyzing(true);
      setAnalysisStep('Rendering acoustic guitar progression');
      const sampleFile = await generatePracticeProgressionFile();
      await handleLoadAndAnalyze(sampleFile);
    } catch (err: unknown) {
      setIsAnalyzing(false);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate sample audio.');
    }
  };

  // Sync HTMLAudioElement playback rate
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
      audioRef.current.loop = loopEnabled;
    }
  }, [playbackRate, loopEnabled]);

  // Smooth RAF playhead polling while playing
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }

    const tick = () => {
      const el = audioRef.current;
      if (el) {
        setCurrentTime(el.currentTime);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  const activeChordAtPlayhead = useMemo<TranscribedChord | null>(() => {
    if (!transcription || transcription.chords.length === 0) return null;
    const found = transcription.chords.find(
      (c) => currentTime >= c.startTime && currentTime < c.endTime
    );
    return found || transcription.chords[0];
  }, [transcription, currentTime]);

  const inspectedChord = useMemo<TranscribedChord | null>(() => {
    if (!transcription || transcription.chords.length === 0) return null;
    if (isPlaying && activeChordAtPlayhead) return activeChordAtPlayhead;
    if (selectedChordId) {
      const match = transcription.chords.find((c) => c.id === selectedChordId);
      if (match) return match;
    }
    return activeChordAtPlayhead;
  }, [transcription, isPlaying, activeChordAtPlayhead, selectedChordId]);

  const nextChordPreview = useMemo<TranscribedChord | null>(() => {
    if (!transcription || !inspectedChord) return null;
    const idx = transcription.chords.findIndex((c) => c.id === inspectedChord.id);
    if (idx >= 0 && idx + 1 < transcription.chords.length) {
      return transcription.chords[idx + 1];
    }
    return null;
  }, [transcription, inspectedChord]);

  // Audition chords in sync during playback if enabled
  useEffect(() => {
    if (!isPlaying || !auditionChords || !activeChordAtPlayhead) {
      if (!isPlaying) lastAuditionedChordIdRef.current = null;
      return;
    }
    if (lastAuditionedChordIdRef.current !== activeChordAtPlayhead.id) {
      lastAuditionedChordIdRef.current = activeChordAtPlayhead.id;
      const transposed = transposeChord(activeChordAtPlayhead.chord, transposeSemitones);
      const shape = capoFret > 0 ? getCapoShapeChord(transposed, capoFret) : transposed;
      const voicings = getGuitarVoicings(shape);
      if (voicings[0]) {
        strumGuitarChord(voicings[0].frets, capoFret, 1.4, 0.45);
      }
    }
  }, [isPlaying, auditionChords, activeChordAtPlayhead, transposeSemitones, capoFret]);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play();
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, []);

  const seekTo = useCallback((timeSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(audioDuration || el.duration || 0, timeSec));
    el.currentTime = clamped;
    setCurrentTime(clamped);
  }, [audioDuration]);

  const jumpChord = useCallback(
    (delta: number) => {
      if (!transcription || transcription.chords.length === 0) return;
      const currentIdx = Math.max(
        0,
        transcription.chords.findIndex((c) => c.id === (inspectedChord?.id || ''))
      );
      const nextIdx = Math.max(
        0,
        Math.min(transcription.chords.length - 1, currentIdx + delta)
      );
      const target = transcription.chords[nextIdx];
      setSelectedChordId(target.id);
      setSelectedVoicingIdx(0);
      seekTo(target.startTime);
    },
    [transcription, inspectedChord, seekTo]
  );

  // Keyboard shortcuts: Space to Play/Pause, Left/Right to jump chord
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!transcription) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        jumpChord(-1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        jumpChord(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [transcription, togglePlay, jumpChord]);

  const handleSelectChord = (chord: TranscribedChord, seekToChord = false) => {
    setSelectedChordId(chord.id);
    setSelectedVoicingIdx(0);
    if (seekToChord) {
      seekTo(chord.startTime);
    }
  };

  const handleUpdateChordSymbol = (chordId: string, newSymbol: string) => {
    setTranscription((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        chords: prev.chords.map((c) => (c.id === chordId ? { ...c, chord: newSymbol } : c)),
      };
    });
  };

  // Compute displayed chord, voicings, notes for inspector
  const inspectorData = useMemo(() => {
    if (!inspectedChord) return null;
    const sounding = transposeChord(inspectedChord.chord, transposeSemitones);
    const shape = capoFret > 0 ? getCapoShapeChord(sounding, capoFret) : sounding;
    const voicings = getGuitarVoicings(shape);
    const safeIdx = selectedVoicingIdx < voicings.length ? selectedVoicingIdx : 0;
    const activeVoicing = voicings[safeIdx] || null;
    const notes = getChordNotes(sounding);
    return {
      sounding,
      shape,
      voicings,
      activeVoicing,
      safeIdx,
      notes,
    };
  }, [inspectedChord, transposeSemitones, capoFret, selectedVoicingIdx]);

  const uniqueChordVocabulary = useMemo(() => {
    if (!transcription) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of transcription.chords) {
      const sounding = transposeChord(c.chord, transposeSemitones);
      const shape = capoFret > 0 ? getCapoShapeChord(sounding, capoFret) : sounding;
      if (shape && shape !== 'N.C.' && !seen.has(shape)) {
        seen.add(shape);
        list.push(shape);
      }
    }
    return list;
  }, [transcription, transposeSemitones, capoFret]);

  const effectiveKey = useMemo(() => {
    if (!transcription) return '';
    return transposeKeyName(transcription.detectedKey, transposeSemitones);
  }, [transcription, transposeSemitones]);

  const buildChordSheetText = () => {
    if (!transcription) return '';
    const lines: string[] = [
      `${transcription.title}`,
      `Key: ${effectiveKey} (${transcription.mode}) · BPM: ${transcription.bpm} · Meter: ${transcription.timeSignature}`,
      `Tuning: ${transcription.tuning} · Capo: ${capoFret === 0 ? 'None' : `Fret ${capoFret}`}`,
      `Strumming: ${transcription.strummingPattern}`,
      '',
      `Harmonic Overview: ${transcription.harmonicSummary}`,
      '',
    ];

    let lastSection = '';
    for (const c of transcription.chords) {
      if (c.section !== lastSection) {
        lines.push(`[${c.section}]`);
        lastSection = c.section;
      }
      const sounding = transposeChord(c.chord, transposeSemitones);
      const shape = capoFret > 0 ? getCapoShapeChord(sounding, capoFret) : sounding;
      lines.push(
        `  ${formatTime(c.startTime)}  ${shape.padEnd(8)} (${c.romanNumeral})  ${
          capoFret > 0 && shape !== sounding ? `[sounds ${sounding}]` : ''
        }`
      );
    }
    return lines.join('\n');
  };

  const handleCopyChart = async () => {
    const text = buildChordSheetText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedChart(true);
    setTimeout(() => setCopiedChart(false), 1800);
  };

  const handleExportChart = () => {
    if (!transcription) return;
    const text = buildChordSheetText();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${transcription.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-chords.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#0E1013] text-[#F3F4F6]">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/mpeg,audio/mp3,audio/wav,audio/m4a,audio/ogg,audio/flac,.mp3,.wav,.m4a,.ogg,.flac"
        onChange={handleFileChange}
        className="hidden"
      />

      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onEnded={() => {
            if (!loopEnabled) setIsPlaying(false);
          }}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0 && audioDuration === 0) {
              setAudioDuration(dur);
            }
          }}
        />
      )}

      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="border-b border-white/8 bg-[#0E1013]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            FretSense
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-400">
            <a
              href="#timeline"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Timeline
            </a>
            <a
              href="#chords"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Chord Chart
            </a>
            <a
              href="#fretboard"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Fretboard
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#0E1013] transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              <Upload className="h-3.5 w-3.5" />
              {audioFile ? 'Load Another MP3' : 'Load MP3'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-[1440px] px-6 py-7">
        {/* Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <p className="min-w-0 flex-1">{errorMessage}</p>
            <div className="flex items-center gap-3 shrink-0">
              {audioFile && !isAnalyzing && (
                <button
                  type="button"
                  onClick={() => void handleLoadAndAnalyze(audioFile)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#0E1013] transition-colors hover:bg-amber-400 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry Analysis
                </button>
              )}
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-xs font-medium text-red-300 underline hover:text-white whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Empty / Upload Dropzone State */}
        {!transcription && !isAnalyzing && (
          <section className="mx-auto mt-6 max-w-4xl">
            <div className="mb-8 text-center">
              <h1
                className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                Load an MP3, hear the harmony, play the guitar voicings
              </h1>
              <p className="mx-auto mt-3 max-w-2xl text-base leading-relaxed text-neutral-400">
                Drop any song or recording to map its tonal center, Roman numeral chord functions,
                capo-adjusted guitar fingerings, and synchronized waveform timeline.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-16 text-center transition-colors ${
                isDraggingFile
                  ? 'border-amber-400 bg-amber-500/8'
                  : 'border-white/15 bg-[#16191E] hover:border-white/25'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-white/10 bg-[#1F242C] text-amber-400">
                <FileAudio className="h-6 w-6" />
              </div>

              <h2 className="mt-5 font-display text-lg font-semibold text-white">
                Drop your MP3 audio file here
              </h2>
              <p className="mt-1.5 text-sm text-neutral-400">
                Supports MP3, WAV, M4A, OGG, and FLAC up to 30 MB
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-[#0E1013] transition-colors hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  <Upload className="h-4 w-4" />
                  Select MP3 File
                </button>

                <button
                  type="button"
                  onClick={() => void handlePracticeSample()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/14 bg-[#1F242C] px-4 py-2.5 text-sm font-medium text-neutral-200 transition-colors hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <Guitar className="h-4 w-4 text-amber-400" />
                  Try Acoustic Guitar Sample
                </button>
              </div>
            </div>

            {/* Quiet 3-column capability strip below dropzone */}
            <div className="mt-10 grid grid-cols-1 gap-6 border-t border-white/8 pt-8 sm:grid-cols-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-white">
                  01. Harmonic Function Analysis
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">
                  Detects key center, modal color, bass inversions, and Roman numeral progressions across sections.
                </p>
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-white">
                  02. Interactive Fretboard & Capo
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">
                  Renders open, barre, and slash-chord fingerings with real-time capo shifting and Web Audio strumming.
                </p>
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-white">
                  03. Synchronized Practice Deck
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">
                  Scrub the waveform, slow down tricky bridges to 0.75x, or export clean chord sheets.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Loading / Analysis State */}
        {isAnalyzing && (
          <section className="mx-auto mt-10 max-w-2xl rounded-xl border border-white/10 bg-[#16191E] p-10 text-center">
            <Loader2 className="mx-auto h-9 w-9 animate-spin text-amber-400" />
            <h2 className="mt-5 font-display text-xl font-semibold text-white">
              {analysisStep || 'Analyzing audio harmony...'}
            </h2>
            <p className="mt-2 text-sm text-neutral-400">
              {audioFile?.name}
              {audioDuration > 0 ? ` · ${formatTime(audioDuration)}` : ''}
            </p>
            <div className="mt-6 h-1.5 w-full overflow-hidden rounded-full bg-white/8">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-amber-500/75" />
            </div>
          </section>
        )}

        {/* Populated Studio Workspace */}
        {transcription && !isAnalyzing && (
          <div className="space-y-6">
            {/* Song Title & Clean Unboxed Metadata Strip */}
            <section className="flex flex-col justify-between gap-5 border-b border-white/8 pb-5 lg:flex-row lg:items-end">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  {transcription.title}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-neutral-400">
                  <span className="font-medium text-amber-300">
                    {effectiveKey} ({transcription.mode})
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{transcription.bpm} BPM</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{transcription.timeSignature}</span>
                  <span aria-hidden="true">·</span>
                  <span>{transcription.tuning}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatTime(audioDuration || transcription.durationSeconds)}
                  </span>
                </div>
              </div>

              {/* Practical Guitarist Tools: Transpose, Capo, Export */}
              <div className="flex flex-wrap items-center gap-3">
                {/* Transpose Control */}
                <div className="flex items-center rounded-lg border border-white/10 bg-[#16191E] px-2 py-1">
                  <span className="px-2 text-xs font-medium text-neutral-400">Transpose</span>
                  <button
                    type="button"
                    onClick={() => setTransposeSemitones((v) => Math.max(-6, v - 1))}
                    aria-label="Transpose down one semitone"
                    className="rounded p-1.5 text-neutral-300 hover:bg-white/8 hover:text-white"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-9 text-center font-mono text-xs font-semibold text-white tabular-nums">
                    {transposeSemitones > 0 ? `+${transposeSemitones}` : transposeSemitones}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTransposeSemitones((v) => Math.min(6, v + 1))}
                    aria-label="Transpose up one semitone"
                    className="rounded p-1.5 text-neutral-300 hover:bg-white/8 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Capo Control */}
                <div className="flex items-center rounded-lg border border-white/10 bg-[#16191E] px-3 py-1.5">
                  <label htmlFor="capo-select" className="mr-2 text-xs font-medium text-neutral-400">
                    Capo
                  </label>
                  <select
                    id="capo-select"
                    value={capoFret}
                    onChange={(e) => setCapoFret(Number(e.target.value))}
                    className="bg-transparent font-mono text-xs font-semibold text-amber-300 focus:outline-none"
                  >
                    <option value={0} className="bg-[#16191E] text-white">
                      Off (0)
                    </option>
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((fret) => (
                      <option key={fret} value={fret} className="bg-[#16191E] text-white">
                        Fret {fret}
                        {fret === transcription.recommendedCapo ? ' (Rec)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {(transposeSemitones !== 0 || capoFret !== (transcription.recommendedCapo || 0)) && (
                  <button
                    type="button"
                    onClick={() => {
                      setTransposeSemitones(0);
                      setCapoFret(transcription.recommendedCapo || 0);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#16191E] px-3 py-2 text-xs font-medium text-neutral-300 hover:border-white/20 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopyChart()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#16191E] px-3 py-2 text-xs font-medium text-neutral-200 hover:border-white/20 hover:text-white whitespace-nowrap shrink-0"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copiedChart ? 'Copied' : 'Copy'}
                </button>

                <button
                  type="button"
                  onClick={handleExportChart}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#16191E] px-3 py-2 text-xs font-medium text-neutral-200 hover:border-white/20 hover:text-white whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
              </div>
            </section>

            {/* Waveform Timeline & Transport Deck */}
            <section id="timeline" className="rounded-xl border border-white/10 bg-[#16191E] p-4 sm:p-5">
              <WaveformTimeline
                peaks={waveformPeaks}
                durationSeconds={audioDuration || transcription.durationSeconds}
                currentTime={currentTime}
                chords={transcription.chords}
                sections={transcription.sections}
                transposeSemitones={transposeSemitones}
                capoFret={capoFret}
                onSeek={seekTo}
              />

              <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => jumpChord(-1)}
                    aria-label="Previous chord"
                    className="rounded-lg border border-white/10 bg-[#12151A] p-2.5 text-neutral-300 hover:border-white/20 hover:text-white"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={togglePlay}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-[#0E1013] transition-colors hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 whitespace-nowrap shrink-0"
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpChord(1)}
                    aria-label="Next chord"
                    className="rounded-lg border border-white/10 bg-[#12151A] p-2.5 text-neutral-300 hover:border-white/20 hover:text-white"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>

                  <span className="ml-2 font-mono text-sm text-neutral-300 tabular-nums">
                    {formatTime(currentTime)} <span className="text-neutral-500">/</span>{' '}
                    {formatTime(audioDuration || transcription.durationSeconds)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {/* Speed selector */}
                  <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#12151A] p-1">
                    {PLAYBACK_RATES.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setPlaybackRate(rate)}
                        className={`rounded-md px-2.5 py-1 font-mono text-xs tabular-nums transition-colors ${
                          playbackRate === rate
                            ? 'bg-[#1F242C] text-amber-300'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setLoopEnabled((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      loopEnabled
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-white/10 bg-[#12151A] text-neutral-400 hover:text-white'
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    Loop
                  </button>

                  <button
                    type="button"
                    onClick={() => setAuditionChords((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      auditionChords
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-white/10 bg-[#12151A] text-neutral-400 hover:text-white'
                    }`}
                  >
                    {auditionChords ? (
                      <Volume2 className="h-3.5 w-3.5" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5" />
                    )}
                    Synth Backing
                  </button>
                </div>
              </div>
            </section>

            {/* Primary 2-Column Studio Workspace */}
            <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
              {/* Left Column: Harmonic Progression & Chord Chart */}
              <section
                id="chords"
                className="flex flex-col rounded-xl border border-white/10 bg-[#16191E] p-5 lg:col-span-8"
              >
                <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-white">
                      Transcribed Guitar Progression
                    </h2>
                    <p className="mt-0.5 text-xs text-neutral-400">
                      Click any chord to seek and inspect its fingering · {transcription.chords.length} chord events
                    </p>
                  </div>

                  {/* Segmented View Toggle */}
                  <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#12151A] p-1">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        viewMode === 'grid'
                          ? 'bg-[#1F242C] text-white'
                          : 'text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      Progression Grid
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('table')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        viewMode === 'table'
                          ? 'bg-[#1F242C] text-white'
                          : 'text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      Harmonic Table
                    </button>
                  </div>
                </div>

                {/* Harmonic Summary & Strumming Guidance */}
                {transcription.harmonicSummary && (
                  <div className="mb-6 border-b border-white/8 pb-5 text-sm leading-relaxed text-neutral-300">
                    <p>{transcription.harmonicSummary}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-400">
                      <span>
                        Suggested pattern:{' '}
                        <span className="font-mono font-medium text-amber-300">
                          {transcription.strummingPattern}
                        </span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Vocabulary:{' '}
                        <span className="font-medium text-neutral-200">
                          {uniqueChordVocabulary.join('  ')}
                        </span>
                      </span>
                    </div>
                  </div>
                )}

                <ChordSheetView
                  chords={transcription.chords}
                  currentTime={currentTime}
                  selectedChordId={inspectedChord?.id ?? null}
                  transposeSemitones={transposeSemitones}
                  capoFret={capoFret}
                  viewMode={viewMode}
                  onSelectChord={handleSelectChord}
                  onUpdateChordSymbol={handleUpdateChordSymbol}
                />
              </section>

              {/* Right Column: Active Fretboard Voicing Inspector */}
              <aside
                id="fretboard"
                className="flex flex-col rounded-xl border border-white/10 bg-[#16191E] p-5 lg:col-span-4"
              >
                <div className="flex items-baseline justify-between border-b border-white/8 pb-3">
                  <h2 className="font-display text-lg font-semibold text-white">
                    Voicing Inspector
                  </h2>
                  {inspectedChord && (
                    <span className="font-mono text-xs text-neutral-400 tabular-nums">
                      {formatTime(inspectedChord.startTime)} – {formatTime(inspectedChord.endTime)}
                    </span>
                  )}
                </div>

                {inspectedChord && inspectorData ? (
                  <div className="mt-5 flex flex-1 flex-col justify-between gap-6">
                    <div>
                      <div className="flex items-baseline justify-between gap-3">
                        <div>
                          <div className="font-display text-4xl font-bold tracking-tight text-amber-300">
                            {inspectorData.shape}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                            <span>Function {inspectedChord.romanNumeral}</span>
                            <span aria-hidden="true">·</span>
                            <span>{inspectedChord.quality || 'Triad'}</span>
                            {capoFret > 0 && inspectorData.shape !== inspectorData.sounding && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-neutral-300">
                                  Sounds {inspectorData.sounding}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {nextChordPreview && (
                          <div className="text-right">
                            <span className="block text-[11px] text-neutral-500">Next chord</span>
                            <button
                              type="button"
                              onClick={() => handleSelectChord(nextChordPreview, true)}
                              className="font-display text-lg font-semibold text-neutral-300 hover:text-amber-300"
                            >
                              {capoFret > 0
                                ? getCapoShapeChord(
                                    transposeChord(nextChordPreview.chord, transposeSemitones),
                                    capoFret
                                  )
                                : transposeChord(nextChordPreview.chord, transposeSemitones)}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Chord Tones */}
                      {inspectorData.notes.length > 0 && (
                        <div className="mt-4 flex items-center justify-between border-y border-white/8 py-2.5 text-xs">
                          <span className="text-neutral-400">Chord tones</span>
                          <span className="font-mono font-medium text-neutral-200">
                            {inspectorData.notes.join(' · ')}
                          </span>
                        </div>
                      )}

                      {/* Voicing Switcher */}
                      {inspectorData.voicings.length > 1 && (
                        <div className="mt-4">
                          <span className="mb-2 block text-xs font-medium text-neutral-400">
                            Fingering position
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {inspectorData.voicings.map((v, idx) => (
                              <button
                                key={v.label}
                                type="button"
                                onClick={() => setSelectedVoicingIdx(idx)}
                                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                  inspectorData.safeIdx === idx
                                    ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                                    : 'bg-[#12151A] text-neutral-400 hover:text-white'
                                }`}
                              >
                                {v.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* SVG Fretboard */}
                      <div className="mt-5 flex justify-center">
                        <FretboardDiagram
                          chordName={inspectorData.shape}
                          voicing={inspectorData.activeVoicing}
                          capoFret={capoFret}
                        />
                      </div>

                      {inspectedChord.voicingHint && (
                        <p className="mt-4 text-center text-xs text-neutral-400">
                          Transcription note: {inspectedChord.voicingHint}
                        </p>
                      )}
                    </div>

                    {/* Quick All-Chords Reference Strip */}
                    {uniqueChordVocabulary.length > 0 && (
                      <div className="border-t border-white/8 pt-4">
                        <span className="mb-2.5 block text-xs font-medium text-neutral-400">
                          Track chord palette (click to strum)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {uniqueChordVocabulary.map((ch) => (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => {
                                const voicings = getGuitarVoicings(ch);
                                if (voicings[0]) {
                                  strumGuitarChord(voicings[0].frets, capoFret, 1.3);
                                }
                              }}
                              className="rounded-md border border-white/10 bg-[#12151A] px-2.5 py-1 font-display text-xs font-semibold text-neutral-200 transition-colors hover:border-amber-500/50 hover:text-amber-300"
                            >
                              {ch}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-1 items-center justify-center py-12 text-sm text-neutral-500">
                    Select any chord from the progression to inspect its guitar voicing.
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
