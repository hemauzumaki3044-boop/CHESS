import React from 'react';
import { Check, Loader2, Zap } from 'lucide-react';
import { ELO_MAX, ELO_MIN, ELO_PRESETS } from '../engine/stockfishService';

interface EloPowerBarProps {
  elo: number;
  confirmedElo: number | null;
  confirmedDepth: number | null;
  isAnalyzing?: boolean;
  disabled?: boolean;
  onChangeElo: (nextElo: number) => void;
}

function formatEloValue(value: number): string {
  return value >= ELO_MAX ? 'Max 3500' : `${value} Elo`;
}

export const EloPowerBar: React.FC<EloPowerBarProps> = ({
  elo,
  confirmedElo,
  confirmedDepth,
  isAnalyzing = false,
  disabled = false,
  onChangeElo,
}) => {
  const isSynced = confirmedElo !== null && confirmedElo === elo;
  const isDepthVerified = isSynced && confirmedDepth !== null && confirmedDepth > 0;

  let verificationText = 'Syncing Elo…';
  let verificationTone: 'verified' | 'ready' | 'syncing' = 'syncing';

  if (isDepthVerified) {
    verificationText = `Engine Active: ${formatEloValue(confirmedElo)} | Depth ${confirmedDepth}`;
    verificationTone = 'verified';
  } else if (isSynced) {
    verificationText = isAnalyzing
      ? `Engine Active: ${formatEloValue(confirmedElo)} | Searching…`
      : `Engine Active: ${formatEloValue(confirmedElo)} | Ready`;
    verificationTone = 'ready';
  }

  return (
    <div
      className="split-compact-elo shrink-0 w-full px-2.5 sm:px-5 py-1.5 border-b border-slate-800/80 bg-[#0C1220] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-1.5 lg:gap-4"
      aria-label="Engine Power Elo Control"
    >
      {/* Mobile Row 1 / Desktop Left: Selected Elo + Live UCI readyok & Depth Verification */}
      <div className="flex items-center justify-between lg:justify-start gap-2 lg:gap-3 min-w-0 lg:shrink-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline text-xs font-medium text-slate-300 whitespace-nowrap">
            Engine Power
          </span>
          <span className="font-mono tabular-nums text-[11px] sm:text-xs font-bold text-slate-100 whitespace-nowrap">
            {formatEloValue(elo)}
          </span>
        </div>

        {/* Live Engine Verification Readout (Mobile inline on Row 1; Desktop appears beside slider below) */}
        <div
          className="lg:hidden flex items-center gap-1 font-mono tabular-nums text-[10px] sm:text-[11px] leading-none whitespace-nowrap min-w-0"
          role="status"
          aria-live="polite"
        >
          {verificationTone === 'syncing' ? (
            <Loader2 className="w-3 h-3 text-amber-400 animate-spin shrink-0" aria-hidden="true" />
          ) : (
            <Check
              className={`w-3 h-3 shrink-0 ${
                verificationTone === 'verified' ? 'text-emerald-400' : 'text-emerald-400/75'
              }`}
              aria-hidden="true"
            />
          )}
          <span
            className={
              verificationTone === 'verified'
                ? 'text-emerald-400 font-semibold'
                : verificationTone === 'ready'
                ? 'text-emerald-300/85 font-medium'
                : 'text-amber-300 font-medium'
            }
          >
            {verificationText}
          </span>
        </div>
      </div>

      {/* Mobile Row 2 / Desktop Center+Right: Slider + Desktop Verification + 5 Elo Presets */}
      <div className="flex items-center justify-between lg:flex-1 gap-2 sm:gap-3 min-w-0">
        {/* Fine-Tune Elo Slider (1350 - 3500) */}
        <div className="flex-1 min-w-[78px] lg:max-w-[260px] flex items-center gap-2">
          <span className="hidden xl:inline font-mono tabular-nums text-[10px] text-slate-500 shrink-0">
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
          <span className="hidden xl:inline font-mono tabular-nums text-[10px] text-slate-500 shrink-0">
            {ELO_MAX}
          </span>
        </div>

        {/* Desktop Live Engine Verification Readout right beside the Elo slider */}
        <div
          className="hidden lg:flex items-center gap-1.5 font-mono tabular-nums text-xs leading-none whitespace-nowrap shrink-0"
          role="status"
          aria-live="polite"
        >
          {verificationTone === 'syncing' ? (
            <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" aria-hidden="true" />
          ) : (
            <Check
              className={`w-3.5 h-3.5 shrink-0 ${
                verificationTone === 'verified' ? 'text-emerald-400' : 'text-emerald-400/75'
              }`}
              aria-hidden="true"
            />
          )}
          <span
            className={
              verificationTone === 'verified'
                ? 'text-emerald-400 font-semibold'
                : verificationTone === 'ready'
                ? 'text-emerald-300/85 font-medium'
                : 'text-amber-300 font-medium'
            }
          >
            {verificationText}
          </span>
        </div>

        {/* Quick Preset Buttons: 1500, 2000, 2500, 2700, Max (3500) */}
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
                className={`px-1.5 sm:px-2 py-1 min-h-[26px] sm:min-h-[28px] rounded-md text-[10px] sm:text-[11px] font-mono tabular-nums font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                  active
                    ? 'bg-emerald-500 text-[#0B0F19]'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {preset.label === 'Max' ? (
                  <>
                    <span className="xl:hidden">Max</span>
                    <span className="hidden xl:inline">Max (3500)</span>
                  </>
                ) : (
                  preset.label
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
