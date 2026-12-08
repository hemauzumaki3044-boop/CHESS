import React from 'react';
import { Zap } from 'lucide-react';
import { ELO_MAX, ELO_MIN, ELO_PRESETS } from '../engine/stockfishService';

interface EloPowerBarProps {
  elo: number;
  disabled?: boolean;
  onChangeElo: (nextElo: number) => void;
}

export const EloPowerBar: React.FC<EloPowerBarProps> = ({
  elo,
  disabled = false,
  onChangeElo,
}) => {
  const isMax = elo >= ELO_MAX;

  return (
    <div
      className="split-compact-elo shrink-0 w-full px-2.5 sm:px-5 py-1.5 border-b border-slate-800/80 bg-[#0C1220] flex items-center justify-between gap-2 sm:gap-4"
      aria-label="Engine Power Elo Control"
    >
      {/* Left Label + Live Elo Readout */}
      <div className="flex items-center gap-1.5 shrink-0">
        <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
        <span className="hidden md:inline text-xs font-medium text-slate-300 whitespace-nowrap">
          Engine Power (Elo)
        </span>
        <span className="md:hidden hidden sm:inline text-xs font-medium text-slate-400 whitespace-nowrap">
          Elo
        </span>
        <span className="font-mono tabular-nums text-[11px] sm:text-xs font-bold text-emerald-400 whitespace-nowrap min-w-[3.1rem] sm:min-w-[4.5rem]">
          {isMax ? 'Max 3500' : `${elo} Elo`}
        </span>
      </div>

      {/* Fine-Tune Elo Slider (1350 - 3500) */}
      <div className="flex-1 min-w-[64px] max-w-md flex items-center gap-2">
        <span className="hidden lg:inline font-mono tabular-nums text-[10px] text-slate-500 shrink-0">
          {ELO_MIN}
        </span>
        <input
          type="range"
          min={ELO_MIN}
          max={ELO_MAX}
          step={25}
          value={elo}
          disabled={disabled}
          onChange={(e) => onChangeElo(Number(e.target.value))}
          aria-label="Fine-tune Stockfish Elo rating from 1350 to 3500"
          className="w-full h-1.5 accent-emerald-500 bg-slate-800 rounded-lg cursor-pointer disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-emerald-400"
        />
        <span className="hidden lg:inline font-mono tabular-nums text-[10px] text-slate-500 shrink-0">
          {ELO_MAX}
        </span>
      </div>

      {/* Quick Preset Buttons: 1500, 2000, 2500, Max (3500) */}
      <div
        className="flex items-center bg-[#0B0F19] border border-slate-800 rounded-lg p-0.5 gap-0.5 shrink-0"
        role="group"
        aria-label="Elo quick presets"
      >
        {ELO_PRESETS.map((preset) => {
          const active = elo === preset.elo;
          return (
            <button
              key={preset.elo}
              type="button"
              disabled={disabled}
              onClick={() => onChangeElo(preset.elo)}
              aria-pressed={active}
              className={`px-1.5 sm:px-2.5 py-1 min-h-[28px] rounded-md text-[10px] sm:text-[11px] font-mono tabular-nums font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                active
                  ? 'bg-emerald-500 text-[#0B0F19]'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {preset.label === 'Max' ? (
                <>
                  <span className="sm:hidden">Max</span>
                  <span className="hidden sm:inline">Max (3500)</span>
                </>
              ) : (
                preset.label
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
