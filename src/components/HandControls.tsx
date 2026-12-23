import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { FingerName, HandJoints, HandState, HandStyle, Language } from '../types/simulator';
import { SelectedHandJoint } from '../engine/handBuilder';
import { HAND_POSE_PRESETS } from '../data/poses';
import { t } from '../i18n/translations';
import { SliderRow } from './ShoulderControlCard';

interface HandControlsProps {
  lang: Language;
  handState: HandState;
  selectedHandJoint: SelectedHandJoint;
  onSelectHandJoint: (sel: SelectedHandJoint) => void;
  showJoints: boolean;
  onChange: (next: HandState) => void;
}

const FINGERS: Array<{ id: FingerName; label: string }> = [
  { id: 'thumb', label: 'Thumb' },
  { id: 'index', label: 'Index' },
  { id: 'middle', label: 'Middle' },
  { id: 'ring', label: 'Ring' },
  { id: 'pinky', label: 'Pinky' },
];

export const HandControls: React.FC<HandControlsProps> = ({
  lang,
  handState,
  selectedHandJoint,
  onSelectHandJoint,
  showJoints,
  onChange,
}) => {
  const [fineTuneOpen, setFineTuneOpen] = useState(false);
  const [activeFinger, setActiveFinger] = useState<FingerName>('index');

  useEffect(() => {
    setActiveFinger(selectedHandJoint.finger);
    if (showJoints) {
      setFineTuneOpen(true);
    }
  }, [selectedHandJoint, showJoints]);

  const isEditingLeft = handState.activeSide === 'left';
  const activeJoints: HandJoints = isEditingLeft ? handState.leftJoints : handState.rightJoints;
  const activePreset = isEditingLeft ? handState.leftPreset : handState.rightPreset;

  const setPreset = (presetId: string) => {
    const preset = HAND_POSE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const cloned = JSON.parse(JSON.stringify(preset.joints)) as HandJoints;
    if (isEditingLeft) {
      onChange({ ...handState, leftPreset: presetId, leftJoints: cloned });
    } else {
      onChange({ ...handState, rightPreset: presetId, rightJoints: cloned });
    }
  };

  const updateFinger = (patch: Partial<HandJoints[FingerName]>) => {
    const nextJoints: HandJoints = {
      ...activeJoints,
      [activeFinger]: { ...activeJoints[activeFinger], ...patch },
    };
    if (isEditingLeft) {
      onChange({ ...handState, leftPreset: '', leftJoints: nextJoints });
    } else {
      onChange({ ...handState, rightPreset: '', rightJoints: nextJoints });
    }
  };

  return (
    <div className="space-y-5">
      {/* Model Section */}
      <section className="space-y-3">
        <h2 className="text-[13px] font-semibold text-neutral-900">{t(lang, 'handModel')}</h2>

        <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
          {(['one', 'both'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onChange({ ...handState, count: c })}
              className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                handState.count === c ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
              }`}
            >
              {c === 'one' ? t(lang, 'oneHand') : t(lang, 'bothHands')}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
          {(['left', 'right'] as const).map((side) => (
            <button
              key={side}
              type="button"
              onClick={() => onChange({ ...handState, activeSide: side })}
              className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                handState.activeSide === side ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
              }`}
            >
              {t(lang, side)}
            </button>
          ))}
        </div>

        <div className="space-y-1.5">
          <div className="text-[12px] text-neutral-600">{t(lang, 'handStyle')}</div>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
            {(['realistic', 'bjd', 'planar'] as HandStyle[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => onChange({ ...handState, style: st })}
                className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                  handState.style === st ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
                }`}
              >
                {t(lang, st)}
              </button>
            ))}
          </div>
        </div>

        {handState.style === 'realistic' && (
          <SliderRow
            label={t(lang, 'boniness')}
            value={handState.boniness}
            min={0}
            max={100}
            step={1}
            onChange={(v) => onChange({ ...handState, boniness: v })}
          />
        )}
      </section>

      <hr className="border-neutral-200" />

      {/* Pose Presets (4x4 grid, 16 presets) */}
      <section className="space-y-3">
        <h2 className="text-[13px] font-semibold text-neutral-900">{t(lang, 'poseSection')}</h2>

        <div className="grid grid-cols-4 gap-1.5">
          {HAND_POSE_PRESETS.map((p) => {
            const active = activePreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`h-8 px-1.5 rounded-md border text-[11px] font-medium truncate transition-colors cursor-pointer ${
                  active
                    ? 'bg-neutral-950 border-neutral-950 text-white'
                    : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-300'
                }`}
              >
                {lang === 'vi' ? p.nameVi : p.nameEn}
              </button>
            );
          })}
        </div>

        {/* Fine-tune joints drawer */}
        <div className="rounded-lg border border-neutral-200 overflow-hidden">
          <button
            type="button"
            onClick={() => setFineTuneOpen((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between text-[12px] font-medium text-neutral-800 hover:bg-neutral-50 cursor-pointer"
          >
            <span>{t(lang, 'fineTuneJoints')}</span>
            {fineTuneOpen ? <ChevronDown className="w-4 h-4 text-neutral-400" /> : <ChevronRight className="w-4 h-4 text-neutral-400" />}
          </button>

          {fineTuneOpen && (
            <div className="p-3 pt-1 border-t border-neutral-100 space-y-3">
              <div className="grid grid-cols-5 gap-1 rounded-md bg-neutral-100 p-0.5 text-[11px] font-medium">
                {FINGERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setActiveFinger(f.id);
                      onSelectHandJoint({
                        side: handState.activeSide,
                        finger: f.id,
                        joint: selectedHandJoint.joint,
                      });
                    }}
                    className={`py-1 rounded transition-colors cursor-pointer ${
                      activeFinger === f.id ? 'bg-neutral-950 text-white' : 'text-neutral-600'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2.5">
                <SliderRow
                  label={activeFinger === 'thumb' ? 'CMC Flexion' : 'MCP Flexion'}
                  value={activeJoints[activeFinger].baseFlex}
                  min={-25}
                  max={100}
                  step={1}
                  unit="°"
                  onChange={(v) => updateFinger({ baseFlex: v })}
                />
                <SliderRow
                  label={t(lang, 'spread')}
                  value={activeJoints[activeFinger].baseSpread}
                  min={-30}
                  max={36}
                  step={1}
                  unit="°"
                  onChange={(v) => updateFinger({ baseSpread: v })}
                />
                <SliderRow
                  label={activeFinger === 'thumb' ? 'MCP Flexion' : 'PIP Flexion'}
                  value={activeJoints[activeFinger].midFlex}
                  min={-10}
                  max={105}
                  step={1}
                  unit="°"
                  onChange={(v) => updateFinger({ midFlex: v })}
                />
                <SliderRow
                  label={activeFinger === 'thumb' ? 'IP Flexion' : 'DIP Flexion'}
                  value={activeJoints[activeFinger].tipFlex}
                  min={-10}
                  max={90}
                  step={1}
                  unit="°"
                  onChange={(v) => updateFinger({ tipFlex: v })}
                />
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
