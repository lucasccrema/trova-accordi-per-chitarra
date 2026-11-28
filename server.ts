import express from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import 'dotenv/config';

const app = express();
const argPortIndex = process.argv.findIndex((a) => a === '--port' || a.startsWith('--port='));
const cliPort =
  argPortIndex >= 0
    ? process.argv[argPortIndex].includes('=')
      ? Number(process.argv[argPortIndex].split('=')[1])
      : Number(process.argv[argPortIndex + 1])
    : NaN;
const PORT = (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : 0) || Number(process.env.PORT) || 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 30 * 1024 * 1024, // 30 MB max MP3/audio upload
  },
});

const ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/webm',
]);

function resolveMimeType(file: Express.Multer.File): string {
  const ext = path.extname(file.originalname).toLowerCase();
  if (ext === '.mp3') return 'audio/mp3';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.aac') return 'audio/aac';
  if (ext === '.webm') return 'audio/webm';
  if (ALLOWED_MIME_TYPES.has(file.mimetype)) return file.mimetype;
  return 'audio/mp3';
}

interface RawChord {
  startTime?: number;
  endTime?: number;
  chord?: string;
  romanNumeral?: string;
  bassNote?: string;
  quality?: string;
  section?: string;
  confidence?: string;
  voicingHint?: string;
}

interface RawSection {
  name?: string;
  startTime?: number;
  endTime?: number;
  harmonicFunction?: string;
}

interface RawAnalysis {
  title?: string;
  detectedKey?: string;
  mode?: string;
  bpm?: number;
  timeSignature?: string;
  recommendedCapo?: number;
  tuning?: string;
  strummingPattern?: string;
  harmonicSummary?: string;
  sections?: RawSection[];
  chords?: RawChord[];
}

app.use(express.json());

app.post('/api/transcribe', upload.single('audio'), async (req: Request, res: Response) => {
  const sendJsonError = (status: number, error: string) => {
    if (!res.headersSent) {
      res.status(status).json({ error });
    } else {
      res.write(`${JSON.stringify({ type: 'error', status, error })}\n`);
      res.end();
    }
  };

  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  try {
    const file = req.file;
    if (!file) {
      sendJsonError(400, 'No audio file was uploaded. Please select an MP3 file.');
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      sendJsonError(
        500,
        'GEMINI_API_KEY is not configured. Please check your key in the Settings > Secrets panel.'
      );
      return;
    }

    // Begin streaming NDJSON immediately so proxies never time out while Gemini analyzes audio
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    sendEvent({ type: 'status', message: 'Preparing audio for harmonic analysis' });
    heartbeatTimer = setInterval(() => {
      sendEvent({ type: 'ping' });
    }, 3000);

    const durationRaw = Number(req.body?.durationSeconds);
    const knownDuration = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0;
    const mimeType = resolveMimeType(file);
    const cleanFileName = file.originalname.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();

    let acousticEvidenceBlock = '';
    if (typeof req.body?.acousticHint === 'string' && req.body.acousticHint.length > 0) {
      try {
        const hint = JSON.parse(req.body.acousticHint) as {
          estimatedKey?: string;
          alternateKeys?: string[];
          estimatedBpm?: number;
          tuningOffsetCents?: number;
          segments?: Array<{
            startTime: number;
            endTime: number;
            dspChord: string;
            bassNote: string;
            topNotes: string[];
            runnerUpChord: string;
          }>;
        };
        const segLines = (hint.segments || [])
          .slice(0, 100)
          .map(
            (s) =>
              `  ${s.startTime.toFixed(2)}s-${s.endTime.toFixed(2)}s | bass=${s.bassNote} | tones=[${(
                s.topNotes || []
              ).join(',')}] | dsp=${s.dspChord} (alt: ${s.runnerUpChord})`
          )
          .join('\n');

        acousticEvidenceBlock = [
          ``,
          `MEASURED ACOUSTIC CHROMAGRAM & BASS FREQUENCY EVIDENCE (computed directly from the PCM audio):`,
          `- Key correlation estimate: ${hint.estimatedKey || 'Unknown'} (alternates: ${(
            hint.alternateKeys || []
          ).join(', ')})`,
          `- Onset flux tempo estimate: ${hint.estimatedBpm || 120} BPM | Tuning offset: ${
            hint.tuningOffsetCents || 0
          } cents`,
          `- Timestamped dual-band FFT bass + harmonic pitch-class segments:`,
          segLines,
          ``,
          `CRITICAL GROUNDING RULES:`,
          `- Cross-check what you hear in the audio against the measured bass note and active pitch classes above.`,
          `- Do NOT shift or transpose the progression into a different key when the measured bass notes and tones clearly establish the sounding pitches.`,
          `- Pay close attention to major 7ths (e.g. Cmaj7, Gmaj7), suspended-to-dominant resolutions (e.g. Bsus4 -> B7, Asus4 -> A7), and slash bass notes.`,
          `- Merge overly split fragments that belong to the same sustained chord, and split a segment if you clearly hear a harmonic change inside it (such as a sus4 resolving to a 7 chord).`,
        ].join('\n');
      } catch {
        // Ignore malformed acoustic hint
      }
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const promptText = [
      `Listen carefully to this entire audio recording ("${cleanFileName || 'Uploaded Track'}")${
        knownDuration > 0 ? ` which is exactly ${knownDuration.toFixed(2)} seconds long` : ''
      }.`,
      `Perform a deep harmonic analysis and accurate guitar chord transcription:`,
      `1. Identify the primary tonal center (detectedKey, e.g. "G Major" or "E Minor"), mode (e.g. "Ionian", "Aeolian", "Dorian", "Mixolydian"), tempo (bpm), and meter (timeSignature, e.g. "4/4", "3/4", "6/8").`,
      `2. Recommend the ideal guitar tuning (usually "Standard (E A D G B E)" unless Drop D or another tuning is clearly audible) and the best capo fret (recommendedCapo: 0 for open keys like G/C/D/E/A, or 1-7 if a capo produces much cleaner open guitar shapes).`,
      `3. Provide a practical guitar strumming or fingerpicking pattern (strummingPattern, e.g. "D - D U - U D U" or "Fingerpick P-i-m-a").`,
      `4. Write a concise harmonicSummary (2-3 sentences) describing the chord progressions, cadences, bass voice-leading, and guitar feel.`,
      `5. Segment the track into musical sections (Intro, Verse 1, Chorus, Bridge, Outro, etc.) with accurate startTime and endTime in seconds.`,
      `6. Transcribe every chord change in chronological order from 0.0 seconds up to ${
        knownDuration > 0 ? knownDuration.toFixed(2) : 'the end of the track'
      }.`,
      `   - Use standard guitar chord symbols (e.g. "G", "Cmaj7", "Gmaj7", "Em7", "Cadd9", "D/F#", "Bsus4", "B7", "F#m7b5"). Use "N.C." only for true silence or unaccompanied drums/percussion.`,
      `   - Include the Roman numeral harmonic function relative to detectedKey (e.g. "IVmaj7", "V", "Imaj7", "V/vi", "vi7").`,
      `   - Include bassNote (pitch class of the lowest bass voice, e.g. "F#" for "D/F#"), quality (e.g. "Major 7th", "Suspended 4th", "Dominant 7th"), section name, confidence ("high", "medium", or "low"), and a brief guitar voicingHint.`,
      `   - Ensure timestamps are monotonic, non-overlapping, and cover the full harmonic timeline accurately.`,
      acousticEvidenceBlock,
    ].join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Clean musical title inferred from audio or filename.' },
        detectedKey: { type: Type.STRING, description: 'Detected musical key, e.g., G Major or E Minor.' },
        mode: { type: Type.STRING, description: 'Primary modal flavor, e.g., Ionian, Aeolian, Dorian, Mixolydian.' },
        bpm: { type: Type.NUMBER, description: 'Estimated tempo in beats per minute.' },
        timeSignature: { type: Type.STRING, description: 'Time signature such as 4/4, 3/4, or 6/8.' },
        recommendedCapo: { type: Type.INTEGER, description: 'Recommended capo fret (0 to 9) for comfortable guitar voicings.' },
        tuning: { type: Type.STRING, description: 'Guitar tuning, e.g., Standard (E A D G B E).' },
        strummingPattern: { type: Type.STRING, description: 'Suggested strumming or picking pattern.' },
        harmonicSummary: { type: Type.STRING, description: '2-3 sentence explanation of the song harmony and progression.' },
        sections: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              startTime: { type: Type.NUMBER },
              endTime: { type: Type.NUMBER },
              harmonicFunction: { type: Type.STRING },
            },
            required: ['name', 'startTime', 'endTime', 'harmonicFunction'],
          },
        },
        chords: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              startTime: { type: Type.NUMBER },
              endTime: { type: Type.NUMBER },
              chord: { type: Type.STRING },
              romanNumeral: { type: Type.STRING },
              bassNote: { type: Type.STRING },
              quality: { type: Type.STRING },
              section: { type: Type.STRING },
              confidence: { type: Type.STRING },
              voicingHint: { type: Type.STRING },
            },
            required: ['startTime', 'endTime', 'chord', 'romanNumeral', 'bassNote', 'quality', 'section', 'confidence', 'voicingHint'],
          },
        },
      },
      required: [
        'title',
        'detectedKey',
        'mode',
        'bpm',
        'timeSignature',
        'recommendedCapo',
        'tuning',
        'strummingPattern',
        'harmonicSummary',
        'sections',
        'chords',
      ],
    };

    let uploadedFileName: string | undefined;
    let audioPart:
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { fileUri: string; mimeType: string } };

    // Use inlineData for files <= 10MB for lowest latency, and Files API for larger MP3s
    if (file.size <= 10 * 1024 * 1024) {
      audioPart = {
        inlineData: {
          mimeType,
          data: file.buffer.toString('base64'),
        },
      };
    } else {
      sendEvent({ type: 'status', message: 'Uploading large audio track for analysis' });
      const blob = new Blob([new Uint8Array(file.buffer)], { type: mimeType });
      const uploaded = await ai.files.upload({
        file: blob,
        config: {
          mimeType,
          displayName: file.originalname || 'audio-track.mp3',
        },
      });
      uploadedFileName = uploaded.name;
      if (!uploaded.uri) {
        throw new Error('Failed to upload large audio file to Gemini Files API.');
      }
      audioPart = {
        fileData: {
          fileUri: uploaded.uri,
          mimeType,
        },
      };
    }

    const isTransientGeminiError = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err);
      return (
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('500') ||
        msg.includes('INTERNAL') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET')
      );
    };

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const generateWithRetryAndFallback = async () => {
      const attempts: Array<{ model: string; thinking?: ThinkingLevel; label: string }> = [
        {
          model: 'gemini-4-hydrogen',
          thinking: ThinkingLevel.MEDIUM,
          label: 'Reconciling audio & chromagram harmony',
        },
        {
          model: 'gemini-4-hydrogen',
          thinking: ThinkingLevel.LOW,
          label: 'Model busy — retrying harmonic analysis',
        },
        {
          model: 'gemini-3.1-flash-lite',
          label: 'Switching to fast harmonic fallback model',
        },
      ];

      let lastErr: unknown;
      for (let i = 0; i < attempts.length; i++) {
        const { model, thinking, label } = attempts[i];
        sendEvent({ type: 'status', message: label });
        try {
          return await ai.models.generateContent({
            model,
            contents: {
              parts: [audioPart, { text: promptText }],
            },
            config: {
              systemInstruction:
                'You are an expert session guitarist, music theorist, and ear-training transcriptionist. Analyze the uploaded audio strictly by listening to its bass movement, harmonic intervals, chord extensions, inversions, and rhythmic chord changes. Return accurate, playable guitar chord transcriptions in valid JSON.',
              responseMimeType: 'application/json',
              responseSchema,
              ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}),
            },
          });
        } catch (err) {
          lastErr = err;
          if (!isTransientGeminiError(err) || i === attempts.length - 1) {
            throw err;
          }
          const backoffMs = 1000 * (i + 1) + Math.floor(Math.random() * 350);
          console.warn(`Gemini transient error on ${model}, retrying in ${backoffMs}ms...`);
          await sleep(backoffMs);
        }
      }
      throw lastErr;
    };

    try {
      const response = await generateWithRetryAndFallback();

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as RawAnalysis;

      const rawChords = Array.isArray(parsed.chords) ? parsed.chords : [];
      const inferredDuration =
        knownDuration > 0
          ? knownDuration
          : rawChords.reduce((max, c) => Math.max(max, Number(c.endTime) || 0), 0);

      const sanitizedChords = rawChords
        .map((c, idx) => {
          const start = Math.max(0, Number(c.startTime) || 0);
          let end = Number(c.endTime) || start + 2;
          if (inferredDuration > 0) {
            end = Math.min(inferredDuration, Math.max(start + 0.1, end));
          } else {
            end = Math.max(start + 0.1, end);
          }
          const conf = c.confidence?.toLowerCase();
          const confidence: 'high' | 'medium' | 'low' =
            conf === 'low' ? 'low' : conf === 'medium' ? 'medium' : 'high';
          return {
            id: `chord-${idx}-${Math.round(start * 100)}`,
            startTime: Number(start.toFixed(2)),
            endTime: Number(end.toFixed(2)),
            chord: (c.chord || 'N.C.').trim(),
            romanNumeral: (c.romanNumeral || '—').trim(),
            bassNote: (c.bassNote || '').trim(),
            quality: (c.quality || '').trim(),
            section: (c.section || 'Main').trim(),
            confidence,
            voicingHint: (c.voicingHint || '').trim(),
          };
        })
        .sort((a, b) => a.startTime - b.startTime);

      const sanitizedSections = (Array.isArray(parsed.sections) ? parsed.sections : [])
        .map((s) => ({
          name: (s.name || 'Section').trim(),
          startTime: Math.max(0, Number(s.startTime) || 0),
          endTime:
            inferredDuration > 0
              ? Math.min(inferredDuration, Math.max(0, Number(s.endTime) || inferredDuration))
              : Math.max(0, Number(s.endTime) || 0),
          harmonicFunction: (s.harmonicFunction || '').trim(),
        }))
        .sort((a, b) => a.startTime - b.startTime);

      sendEvent({
        type: 'result',
        data: {
          title: (parsed.title || cleanFileName || 'Untitled Track').trim(),
          detectedKey: (parsed.detectedKey || 'C Major').trim(),
          mode: (parsed.mode || 'Ionian').trim(),
          bpm: Math.round(Number(parsed.bpm) || 120),
          timeSignature: (parsed.timeSignature || '4/4').trim(),
          recommendedCapo: Math.max(0, Math.min(11, Math.round(Number(parsed.recommendedCapo) || 0))),
          tuning: (parsed.tuning || 'Standard (E A D G B E)').trim(),
          strummingPattern: (parsed.strummingPattern || 'D - D U - U D U').trim(),
          harmonicSummary: (parsed.harmonicSummary || '').trim(),
          durationSeconds: inferredDuration,
          sections: sanitizedSections,
          chords: sanitizedChords,
        },
      });
      res.end();
    } finally {
      if (uploadedFileName) {
        await ai.files.delete({ name: uploadedFileName }).catch(() => {});
      }
    }
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : 'Unexpected error analyzing audio.';
    let readable = rawMsg;
    try {
      const parsedErr = JSON.parse(rawMsg) as { error?: { message?: string } };
      if (parsedErr?.error?.message) readable = parsedErr.error.message;
    } catch {
      // keep rawMsg
    }

    console.error('Transcription error:', err);
    if (rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID')) {
      sendJsonError(403, 'Gemini API authentication failed. Please verify your API key in Settings > Secrets.');
      return;
    }
    if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      sendJsonError(429, 'Gemini API rate limit or quota reached. Please wait a moment and try again.');
      return;
    }
    if (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE') || rawMsg.includes('high demand')) {
      sendJsonError(
        503,
        'The audio analysis model is experiencing temporary high demand. Click Retry Analysis to run it again.'
      );
      return;
    }
    sendJsonError(500, readable);
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
  }
});

// Ensure any unmatched /api/* route returns JSON, never HTML
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Handle all API/upload errors as JSON so Express never falls back to HTML error pages
app.use((err: unknown, req: Request, res: Response, next: (e?: unknown) => void) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'Audio file exceeds the 30 MB limit. Please upload a smaller MP3.' });
      return;
    }
    res.status(400).json({ error: err.message });
    return;
  }
  if (req.path.startsWith('/api')) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({ error: msg });
    return;
  }
  next(err);
});

async function startServer() {
  const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
  const isProd = process.env.NODE_ENV !== 'development' && fs.existsSync(distIndex);

  if (isProd) {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FretSense server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
