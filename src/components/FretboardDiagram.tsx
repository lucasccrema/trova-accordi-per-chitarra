import React from 'react';
import { Volume2 } from 'lucide-react';
import type { GuitarVoicing } from '../types/harmony';
import { STRING_NAMES } from '../utils/guitarChords';
import { strumGuitarChord } from '../utils/audioSynth';

interface FretboardDiagramProps {
  chordName: string;
  voicing: GuitarVoicing | null;
  capoFret?: number;
  compact?: boolean;
}

export const FretboardDiagram: React.FC<FretboardDiagramProps> = ({
  chordName,
  voicing,
  capoFret = 0,
  compact = false,
}) => {
  if (!voicing) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-white/10 bg-[#12151A] px-4 py-8 text-center">
        <p className="font-display text-lg font-semibold text-neutral-400">{chordName || 'N.C.'}</p>
        <p className="mt-1 text-xs text-neutral-500">No guitar fingering required</p>
      </div>
    );
  }

  const numStrings = 6;
  const numFrets = 5;
  const width = compact ? 168 : 220;
  const height = compact ? 196 : 244;
  const padLeft = compact ? 24 : 34;
  const padRight = compact ? 16 : 22;
  const padTop = compact ? 28 : 34;
  const padBottom = compact ? 24 : 28;

  const gridW = width - padLeft - padRight;
  const gridH = height - padTop - padBottom;
  const stringStep = gridW / (numStrings - 1);
  const fretStep = gridH / numFrets;

  const minPositiveFret = voicing.frets.reduce((min, f) => (f > 0 && f < min ? f : min), 99);
  const maxFret = voicing.frets.reduce((max, f) => (f > max ? f : max), 0);
  const startFret = maxFret <= 4 ? 1 : Math.max(1, voicing.baseFret || minPositiveFret);
  const showNut = startFret === 1;

  const handleStrum = () => {
    strumGuitarChord(voicing.frets, capoFret, 1.5);
  };

  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={handleStrum}
        title={`Strum ${chordName} (${voicing.label})`}
        className="group relative rounded-lg border border-white/10 bg-[#12151A] p-3 transition-colors hover:border-amber-500/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Guitar chord diagram for ${chordName}, ${voicing.label}`}
          className="block select-none"
        >
          {/* Base fret label when higher up the neck */}
          {!showNut && (
            <text
              x={padLeft - 8}
              y={padTop + fretStep * 0.62}
              textAnchor="end"
              className="fill-amber-400 font-mono text-[11px] font-medium tabular-nums"
            >
              {startFret}fr
            </text>
          )}

          {/* Top Nut or Thin Fret Line */}
          {showNut ? (
            <rect
              x={padLeft - 1}
              y={padTop - 3}
              width={gridW + 2}
              height={4.5}
              rx={1}
              fill="#E5E7EB"
            />
          ) : (
            <line
              x1={padLeft}
              y1={padTop}
              x2={padLeft + gridW}
              y2={padTop}
              stroke="rgba(255,255,255,0.28)"
              strokeWidth={1.5}
            />
          )}

          {/* Horizontal Fret Wires */}
          {Array.from({ length: numFrets }).map((_, idx) => {
            const y = padTop + (idx + 1) * fretStep;
            return (
              <line
                key={`fret-${idx}`}
                x1={padLeft}
                y1={y}
                x2={padLeft + gridW}
                y2={y}
                stroke="rgba(255,255,255,0.18)"
                strokeWidth={1.25}
              />
            );
          })}

          {/* Vertical Strings (thicker on bass E/A/D, thinner on treble G/B/e) */}
          {Array.from({ length: numStrings }).map((_, sIdx) => {
            const x = padLeft + sIdx * stringStep;
            const strokeW = 2.0 - sIdx * 0.18;
            return (
              <line
                key={`string-${sIdx}`}
                x1={x}
                y1={padTop}
                x2={x}
                y2={padTop + gridH}
                stroke="rgba(229,231,235,0.42)"
                strokeWidth={strokeW}
              />
            );
          })}

          {/* Barre Indicator */}
          {voicing.barre && (() => {
            const relFret = voicing.barre.fret - startFret + 1;
            if (relFret < 1 || relFret > numFrets) return null;
            const x1 = padLeft + voicing.barre.fromString * stringStep;
            const x2 = padLeft + voicing.barre.toString * stringStep;
            const y = padTop + (relFret - 0.5) * fretStep;
            const r = compact ? 7.5 : 9;
            return (
              <rect
                x={x1 - r}
                y={y - r}
                width={x2 - x1 + r * 2}
                height={r * 2}
                rx={r}
                fill="#F59E0B"
                fillOpacity={0.92}
              />
            );
          })()}

          {/* Open / Muted Markers & Finger Dots */}
          {voicing.frets.map((fret, sIdx) => {
            const x = padLeft + sIdx * stringStep;
            const headerY = padTop - (compact ? 13 : 15);

            if (fret === -1) {
              const d = compact ? 3.5 : 4.2;
              return (
                <g key={`mute-${sIdx}`} stroke="#9CA3AF" strokeWidth={1.6} strokeLinecap="round">
                  <line x1={x - d} y1={headerY - d} x2={x + d} y2={headerY + d} />
                  <line x1={x + d} y1={headerY - d} x2={x - d} y2={headerY + d} />
                </g>
              );
            }

            if (fret === 0) {
              return (
                <circle
                  key={`open-${sIdx}`}
                  cx={x}
                  cy={headerY}
                  r={compact ? 4 : 4.8}
                  fill="none"
                  stroke="#E5E7EB"
                  strokeWidth={1.6}
                />
              );
            }

            const relFret = fret - startFret + 1;
            if (relFret < 1 || relFret > numFrets) return null;
            const y = padTop + (relFret - 0.5) * fretStep;
            const finger = voicing.fingers[sIdx];
            const isPartOfBarre =
              voicing.barre &&
              fret === voicing.barre.fret &&
              sIdx >= voicing.barre.fromString &&
              sIdx <= voicing.barre.toString;

            return (
              <g key={`dot-${sIdx}`}>
                {!isPartOfBarre && (
                  <circle
                    cx={x}
                    cy={y}
                    r={compact ? 7.5 : 9.2}
                    fill="#F59E0B"
                  />
                )}
                {finger > 0 && (
                  <text
                    x={x}
                    y={y + (compact ? 3.2 : 3.6)}
                    textAnchor="middle"
                    className="fill-[#0E1013] font-mono text-[10px] font-bold"
                  >
                    {finger}
                  </text>
                )}
              </g>
            );
          })}

          {/* Bottom String Labels */}
          {STRING_NAMES.map((name, sIdx) => {
            const x = padLeft + sIdx * stringStep;
            return (
              <text
                key={`label-${sIdx}`}
                x={x}
                y={height - 6}
                textAnchor="middle"
                className="fill-neutral-500 font-mono text-[10px]"
              >
                {name}
              </text>
            );
          })}
        </svg>

        <span className="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] font-medium text-neutral-400 transition-colors group-hover:text-amber-300">
          <Volume2 className="h-3.5 w-3.5" />
          Strum voicing
        </span>
      </button>
    </div>
  );
};
