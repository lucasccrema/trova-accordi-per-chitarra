import React, { useMemo, useState } from 'react';
import { Check, Pencil, Volume2 } from 'lucide-react';
import type { TranscribedChord } from '../types/harmony';
import { getCapoShapeChord, getGuitarVoicings, transposeChord } from '../utils/guitarChords';
import { strumGuitarChord } from '../utils/audioSynth';
import { formatTime } from './WaveformTimeline';

interface ChordSheetViewProps {
  chords: TranscribedChord[];
  currentTime: number;
  selectedChordId: string | null;
  transposeSemitones: number;
  capoFret: number;
  viewMode: 'grid' | 'table';
  onSelectChord: (chord: TranscribedChord, seekToChord?: boolean) => void;
  onUpdateChordSymbol: (chordId: string, newSymbol: string) => void;
}

export const ChordSheetView: React.FC<ChordSheetViewProps> = ({
  chords,
  currentTime,
  selectedChordId,
  transposeSemitones,
  capoFret,
  viewMode,
  onSelectChord,
  onUpdateChordSymbol,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [sectionFilter, setSectionFilter] = useState<string>('All');

  const sectionNames = useMemo(() => {
    const seen = new Set<string>();
    chords.forEach((c) => seen.add(c.section || 'Main'));
    return ['All', ...Array.from(seen)];
  }, [chords]);

  const filteredChords = useMemo(() => {
    if (sectionFilter === 'All') return chords;
    return chords.filter((c) => (c.section || 'Main') === sectionFilter);
  }, [chords, sectionFilter]);

  // Group contiguous chords by section for Progression Grid
  const groupedSections = useMemo(() => {
    const groups: Array<{ section: string; items: TranscribedChord[] }> = [];
    for (const c of filteredChords) {
      const sec = c.section || 'Main';
      const last = groups[groups.length - 1];
      if (last && last.section === sec) {
        last.items.push(c);
      } else {
        groups.push({ section: sec, items: [c] });
      }
    }
    return groups;
  }, [filteredChords]);

  const beginEdit = (e: React.MouseEvent, chord: TranscribedChord) => {
    e.stopPropagation();
    setEditingId(chord.id);
    setEditValue(chord.chord);
  };

  const commitEdit = (chordId: string) => {
    const cleaned = editValue.trim();
    if (cleaned) {
      onUpdateChordSymbol(chordId, cleaned);
    }
    setEditingId(null);
  };

  const quickStrum = (e: React.MouseEvent, displayChord: string) => {
    e.stopPropagation();
    const voicings = getGuitarVoicings(displayChord);
    if (voicings[0]) {
      strumGuitarChord(voicings[0].frets, capoFret, 1.3);
    }
  };

  return (
    <div className="flex flex-col">
      {/* Section filter bar */}
      {sectionNames.length > 2 && (
        <div className="mb-5 flex flex-wrap items-center gap-1 border-b border-white/8 pb-3">
          {sectionNames.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => setSectionFilter(sec)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                sectionFilter === sec
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'text-neutral-400 hover:bg-white/5 hover:text-neutral-200'
              }`}
            >
              {sec}
            </button>
          ))}
        </div>
      )}

      {viewMode === 'grid' ? (
        <div className="space-y-7">
          {groupedSections.map((group, gIdx) => (
            <section key={`${group.section}-${gIdx}`}>
              <div className="mb-3 flex items-baseline justify-between border-b border-white/8 pb-2">
                <h3 className="font-display text-sm font-semibold text-neutral-200">
                  {group.section}
                </h3>
                <span className="font-mono text-xs text-neutral-500 tabular-nums">
                  {formatTime(group.items[0]?.startTime ?? 0)} –{' '}
                  {formatTime(group.items[group.items.length - 1]?.endTime ?? 0)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                {group.items.map((item) => {
                  const isPlayingHere =
                    currentTime >= item.startTime && currentTime < item.endTime;
                  const isSelected = selectedChordId === item.id;
                  const soundingChord = transposeChord(item.chord, transposeSemitones);
                  const displayChord =
                    capoFret > 0 ? getCapoShapeChord(soundingChord, capoFret) : soundingChord;
                  const isEditing = editingId === item.id;

                  return (
                    <div
                      key={item.id}
                      onClick={() => !isEditing && onSelectChord(item, true)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectChord(item, true);
                        }
                      }}
                      className={`group relative flex cursor-pointer flex-col justify-between rounded-lg border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                        isPlayingHere
                          ? 'border-amber-500/80 bg-amber-500/12'
                          : isSelected
                          ? 'border-white/25 bg-[#1F242C]'
                          : 'border-white/8 bg-[#12151A] hover:border-white/18 hover:bg-[#191D24]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              commitEdit(item.id);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="flex w-full items-center gap-1"
                          >
                            <input
                              type="text"
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              autoFocus
                              onBlur={() => commitEdit(item.id)}
                              className="w-full rounded border border-amber-500/50 bg-[#0E1013] px-2 py-0.5 font-display text-base font-bold text-white focus:outline-none"
                            />
                            <button
                              type="submit"
                              aria-label="Save chord"
                              className="rounded p-1 text-amber-400 hover:bg-white/10"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        ) : (
                          <>
                            <div className="min-w-0">
                              <span
                                className={`block truncate font-display text-xl font-bold tracking-tight ${
                                  isPlayingHere ? 'text-amber-300' : 'text-neutral-100'
                                }`}
                              >
                                {displayChord}
                              </span>
                              {capoFret > 0 && displayChord !== soundingChord && (
                                <span className="mt-0.5 block font-mono text-[11px] text-neutral-400">
                                  sounds {soundingChord}
                                </span>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={(e) => quickStrum(e, displayChord)}
                                aria-label={`Strum ${displayChord}`}
                                className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-amber-300"
                              >
                                <Volume2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => beginEdit(e, item)}
                                aria-label={`Edit ${displayChord}`}
                                className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-neutral-200"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between text-xs text-neutral-400">
                        <span className="font-medium text-neutral-400">{item.romanNumeral}</span>
                        <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                          {formatTime(item.startTime)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-white/8 bg-[#12151A]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs font-medium text-neutral-400">
                <th className="px-4 py-3 font-medium">Time</th>
                <th className="px-4 py-3 font-medium">Section</th>
                <th className="px-4 py-3 font-medium">Chord</th>
                <th className="px-4 py-3 font-medium">Function</th>
                <th className="px-4 py-3 font-medium">Quality</th>
                <th className="px-4 py-3 font-medium">Voicing Note</th>
                <th className="px-4 py-3 text-right font-medium">Listen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {filteredChords.map((item) => {
                const isPlayingHere =
                  currentTime >= item.startTime && currentTime < item.endTime;
                const soundingChord = transposeChord(item.chord, transposeSemitones);
                const displayChord =
                  capoFret > 0 ? getCapoShapeChord(soundingChord, capoFret) : soundingChord;

                return (
                  <tr
                    key={item.id}
                    onClick={() => onSelectChord(item, true)}
                    className={`cursor-pointer transition-colors ${
                      isPlayingHere
                        ? 'bg-amber-500/12 text-amber-200'
                        : 'hover:bg-white/4 text-neutral-200'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-mono text-xs text-neutral-400 tabular-nums whitespace-nowrap">
                      {formatTime(item.startTime)} – {formatTime(item.endTime)}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-neutral-300 whitespace-nowrap">
                      {item.section}
                    </td>
                    <td className="px-4 py-2.5 font-display text-base font-bold whitespace-nowrap">
                      {displayChord}
                      {capoFret > 0 && displayChord !== soundingChord && (
                        <span className="ml-2 font-mono text-xs font-normal text-neutral-400">
                          ({soundingChord})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-neutral-300 whitespace-nowrap">
                      {item.romanNumeral}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-neutral-400 whitespace-nowrap">
                      {item.quality || 'Triad'}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-neutral-400">
                      {item.voicingHint || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => quickStrum(e, displayChord)}
                        aria-label={`Strum ${displayChord}`}
                        className="inline-flex items-center justify-center rounded p-1.5 text-neutral-400 hover:bg-white/10 hover:text-amber-300"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
