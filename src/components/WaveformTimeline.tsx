import React, { useEffect, useRef, useState } from 'react';
import type { SongSection, TranscribedChord } from '../types/harmony';
import { getCapoShapeChord, transposeChord } from '../utils/guitarChords';

interface WaveformTimelineProps {
  peaks: number[];
  durationSeconds: number;
  currentTime: number;
  chords: TranscribedChord[];
  sections: SongSection[];
  transposeSemitones: number;
  capoFret: number;
  onSeek: (timeSeconds: number) => void;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const WaveformTimeline: React.FC<WaveformTimelineProps> = ({
  peaks,
  durationSeconds,
  currentTime,
  chords,
  sections,
  transposeSemitones,
  capoFret,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);

  const safeDuration = Math.max(0.1, durationSeconds);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = 112;
      const dpr = window.devicePixelRatio || 1;

      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const sectionBandH = 22;
      const waveTop = sectionBandH + 6;
      const waveHeight = height - waveTop - 22;
      const waveMidY = waveTop + waveHeight / 2;

      // 1. Section bands at top
      sections.forEach((sec, idx) => {
        const x1 = (sec.startTime / safeDuration) * width;
        const x2 = (sec.endTime / safeDuration) * width;
        const w = Math.max(1, x2 - x1);
        ctx.fillStyle = idx % 2 === 0 ? 'rgba(255, 255, 255, 0.04)' : 'rgba(255, 255, 255, 0.015)';
        ctx.fillRect(x1, 0, w, sectionBandH);

        if (x1 > 0) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
          ctx.beginPath();
          ctx.moveTo(x1, 0);
          ctx.lineTo(x1, sectionBandH);
          ctx.stroke();
        }

        if (w > 46) {
          ctx.fillStyle = '#9CA3AF';
          ctx.font = '500 10px "DM Sans", sans-serif';
          ctx.textBaseline = 'middle';
          ctx.fillText(sec.name, x1 + 8, sectionBandH / 2);
        }
      });

      // Divider below sections
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.moveTo(0, sectionBandH);
      ctx.lineTo(width, sectionBandH);
      ctx.stroke();

      // 2. Chord change grid lines & labels at bottom
      let lastLabelX = -100;
      chords.forEach((c) => {
        const x = (c.startTime / safeDuration) * width;
        const isActive = currentTime >= c.startTime && currentTime < c.endTime;

        ctx.strokeStyle = isActive ? 'rgba(245, 158, 11, 0.45)' : 'rgba(255, 255, 255, 0.09)';
        ctx.lineWidth = isActive ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x, sectionBandH);
        ctx.lineTo(x, height);
        ctx.stroke();

        const transposed = transposeChord(c.chord, transposeSemitones);
        const displayChord = capoFret > 0 ? getCapoShapeChord(transposed, capoFret) : transposed;

        if (x - lastLabelX >= 38 && x < width - 20) {
          ctx.fillStyle = isActive ? '#FBBF24' : '#9CA3AF';
          ctx.font = isActive ? '600 11px "Bricolage Grotesque", sans-serif' : '500 10px "DM Sans", sans-serif';
          ctx.textBaseline = 'bottom';
          ctx.fillText(displayChord, x + 4, height - 4);
          lastLabelX = x;
        }
      });

      // 3. Waveform bars
      const barCount = peaks.length || 120;
      const barSlot = width / barCount;
      const barWidth = Math.max(1.5, barSlot - 1.2);
      const playX = (currentTime / safeDuration) * width;

      for (let i = 0; i < barCount; i++) {
        const amp = peaks[i] ?? 0.2;
        const x = i * barSlot;
        const barH = Math.max(3, amp * waveHeight * 0.92);
        const isPlayed = x <= playX;

        ctx.fillStyle = isPlayed ? '#F59E0B' : 'rgba(156, 163, 175, 0.34)';
        ctx.fillRect(x, waveMidY - barH / 2, barWidth, barH);
      }

      // 4. Playhead line
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(playX, 0);
      ctx.lineTo(playX, height);
      ctx.stroke();

      ctx.fillStyle = '#FBBF24';
      ctx.beginPath();
      ctx.arc(playX, sectionBandH, 3.5, 0, Math.PI * 2);
      ctx.fill();
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(container);
    return () => observer.disconnect();
  }, [peaks, safeDuration, currentTime, chords, sections, transposeSemitones, capoFret]);

  const computeTimeFromPointer = (clientX: number): number => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    onSeek(computeTimeFromPointer(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setHoverX(Math.max(24, Math.min(rect.width - 24, e.clientX - rect.left)));
      setHoverTime(computeTimeFromPointer(e.clientX));
    }
    if (isDragging) {
      onSeek(computeTimeFromPointer(e.clientX));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDragging) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setIsDragging(false);
    }
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        setHoverTime(null);
        setIsDragging(false);
      }}
      className="relative w-full cursor-pointer select-none overflow-hidden rounded-lg border border-white/10 bg-[#12151A]"
      role="slider"
      aria-label="Audio timeline scrubber"
      aria-valuemin={0}
      aria-valuemax={Math.round(safeDuration)}
      aria-valuenow={Math.round(currentTime)}
    >
      <canvas ref={canvasRef} className="block w-full" />
      {hoverTime !== null && (
        <div
          style={{ left: `${hoverX}px` }}
          className="pointer-events-none absolute top-1 -translate-x-1/2 rounded bg-[#0E1013]/95 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 tabular-nums ring-1 ring-white/15"
        >
          {formatTime(hoverTime)}
        </div>
      )}
    </div>
  );
};
