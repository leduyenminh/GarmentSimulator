import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { ArmPose, BodyPose, Language, ShoulderPosition } from '../types/simulator';
import { JointGizmoId } from '../engine/mannequinRig';
import { t } from '../i18n/translations';

interface ShoulderControlCardProps {
  lang: Language;
  pose: BodyPose;
  selectedJoint: JointGizmoId;
  onSelectJoint: (id: JointGizmoId) => void;
  onChangePose: (next: BodyPose) => void;
  onResetPose: () => void;
}

type JointTab = 'shoulderPos' | 'armRot' | 'torso' | 'legs';

export const ShoulderControlCard: React.FC<ShoulderControlCardProps> = ({
  lang,
  pose,
  selectedJoint,
  onSelectJoint,
  onChangePose,
  onResetPose,
}) => {
  const [activeSide, setActiveSide] = useState<'left' | 'right'>('left');
  const [mirrorLR, setMirrorLR] = useState(true);
  const [tab, setTab] = useState<JointTab>('shoulderPos');

  // Sync sidebar tab & active side when user clicks a 3D joint dot in the viewport!
  useEffect(() => {
    if (selectedJoint === 'leftShoulderPos') {
      setTab('shoulderPos');
      setActiveSide('left');
    } else if (selectedJoint === 'rightShoulderPos') {
      setTab('shoulderPos');
      setActiveSide('right');
    } else if (selectedJoint === 'leftElbow' || selectedJoint === 'leftWrist') {
      setTab('armRot');
      setActiveSide('left');
    } else if (selectedJoint === 'rightElbow' || selectedJoint === 'rightWrist') {
      setTab('armRot');
      setActiveSide('right');
    } else if (selectedJoint === 'chest') {
      setTab('torso');
    } else if (selectedJoint === 'leftKnee') {
      setTab('legs');
      setActiveSide('left');
    } else if (selectedJoint === 'rightKnee') {
      setTab('legs');
      setActiveSide('right');
    }
  }, [selectedJoint]);

  const handleTabChange = (nextTab: JointTab) => {
    setTab(nextTab);
    if (nextTab === 'shoulderPos') {
      onSelectJoint(activeSide === 'left' ? 'leftShoulderPos' : 'rightShoulderPos');
    } else if (nextTab === 'armRot') {
      onSelectJoint(activeSide === 'left' ? 'leftElbow' : 'rightElbow');
    } else if (nextTab === 'torso') {
      onSelectJoint('chest');
    } else if (nextTab === 'legs') {
      onSelectJoint(activeSide === 'left' ? 'leftKnee' : 'rightKnee');
    }
  };

  const handleSideChange = (side: 'left' | 'right') => {
    setActiveSide(side);
    if (tab === 'shoulderPos') {
      onSelectJoint(side === 'left' ? 'leftShoulderPos' : 'rightShoulderPos');
    } else if (tab === 'armRot') {
      onSelectJoint(side === 'left' ? 'leftElbow' : 'rightElbow');
    } else if (tab === 'legs') {
      onSelectJoint(side === 'left' ? 'leftKnee' : 'rightKnee');
    }
  };

  const activeArm: ArmPose = activeSide === 'left' ? pose.leftArm : pose.rightArm;

  const updateShoulderPos = (patch: Partial<ShoulderPosition>) => {
    const next: BodyPose = {
      ...pose,
      leftArm: { ...pose.leftArm, shoulderPos: { ...pose.leftArm.shoulderPos } },
      rightArm: { ...pose.rightArm, shoulderPos: { ...pose.rightArm.shoulderPos } },
    };
    if (mirrorLR || activeSide === 'left') {
      next.leftArm.shoulderPos = { ...next.leftArm.shoulderPos, ...patch };
    }
    if (mirrorLR || activeSide === 'right') {
      next.rightArm.shoulderPos = { ...next.rightArm.shoulderPos, ...patch };
    }
    onChangePose(next);
  };

  const updateArmAngles = (patch: Partial<Omit<ArmPose, 'shoulderPos'>>) => {
    const next: BodyPose = {
      ...pose,
      leftArm: { ...pose.leftArm },
      rightArm: { ...pose.rightArm },
    };
    if (mirrorLR || activeSide === 'left') {
      next.leftArm = { ...next.leftArm, ...patch };
    }
    if (mirrorLR || activeSide === 'right') {
      next.rightArm = { ...next.rightArm, ...patch };
    }
    onChangePose(next);
  };

  const updateLegAngles = (
    key: 'hipRaiseFront' | 'hipRaiseSide' | 'kneeBend',
    val: number,
  ) => {
    const next: BodyPose = {
      ...pose,
      leftLeg: { ...pose.leftLeg },
      rightLeg: { ...pose.rightLeg },
    };
    if (mirrorLR || activeSide === 'left') next.leftLeg[key] = val;
    if (mirrorLR || activeSide === 'right') next.rightLeg[key] = val;
    onChangePose(next);
  };

  // Live Clavicle Silhouette Diagram coordinates (viewer perspective: mannequin's Right on left, Left on right)
  const rElev = pose.rightArm.shoulderPos.elevation;
  const lElev = pose.leftArm.shoulderPos.elevation;
  const rW = pose.rightArm.shoulderPos.width;
  const lW = pose.leftArm.shoulderPos.width;
  const rProt = pose.rightArm.shoulderPos.protraction;
  const lProt = pose.leftArm.shoulderPos.protraction;

  const rightX = 48 - rW * 2.6;
  const rightY = 44 - rElev * 2.2;
  const leftX = 152 + lW * 2.6;
  const leftY = 44 - lElev * 2.2;

  return (
    <div className="space-y-3">
      {/* Header row with Mirror L/R toggle */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-[13px] font-semibold text-neutral-900">
            {t(lang, 'shoulderSection')}
          </h3>
          <p className="text-[11px] text-neutral-500">{t(lang, 'shoulderSubtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onResetPose}
          title={t(lang, 'resetPose')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 hover:border-neutral-300 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Reset
        </button>
      </div>

      {/* Live Visual Clavicle / Shoulder Alignment Diagram */}
      <div className="rounded-lg border border-neutral-200 bg-neutral-50/80 px-3 py-2 flex items-center justify-between gap-2">
        <svg viewBox="0 0 200 72" className="w-full h-[64px]">
          {/* Reference neutral horizontal shoulder line */}
          <line x1="24" y1="44" x2="176" y2="44" stroke="#d4d4d8" strokeDasharray="3 3" strokeWidth="1" />
          {/* Neck & Head silhouette */}
          <circle cx="100" cy="14" r="9" fill="#e5e7eb" stroke="#a1a1aa" strokeWidth="1" />
          <path d="M93 22 L92 36 L108 36 L107 22 Z" fill="#e5e7eb" />
          {/* Torso core */}
          <path d={`M ${rightX + 8} ${rightY + 18} L 100 66 L ${leftX - 8} ${leftY + 18}`} fill="none" stroke="#d4d4d8" strokeWidth="1.5" />
          {/* Clavicle bones */}
          <line x1="100" y1="36" x2={rightX} y2={rightY} stroke="#171717" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="100" y1="36" x2={leftX} y2={leftY} stroke="#171717" strokeWidth="2.4" strokeLinecap="round" />
          {/* Sternum anchor */}
          <circle cx="100" cy="36" r="3" fill="#171717" />
          {/* Right Shoulder socket (amber diamond, size subtly reflects forward/back protraction) */}
          <g transform={`translate(${rightX}, ${rightY})`}>
            <polygon
              points={`0,${-(6 + rProt * 0.35)} ${6 + rProt * 0.35},0 0,${6 + rProt * 0.35} ${-(6 + rProt * 0.35)},0`}
              fill={!mirrorLR && activeSide === 'right' ? '#d97706' : '#f59e0b'}
              stroke="#ffffff"
              strokeWidth="1.2"
            />
            <text x="0" y="16" textAnchor="middle" fontSize="9" fill="#71717a" fontWeight="600">
              R
            </text>
          </g>
          {/* Left Shoulder socket */}
          <g transform={`translate(${leftX}, ${leftY})`}>
            <polygon
              points={`0,${-(6 + lProt * 0.35)} ${6 + lProt * 0.35},0 0,${6 + lProt * 0.35} ${-(6 + lProt * 0.35)},0`}
              fill={!mirrorLR && activeSide === 'left' ? '#d97706' : '#f59e0b'}
              stroke="#ffffff"
              strokeWidth="1.2"
            />
            <text x="0" y="16" textAnchor="middle" fontSize="9" fill="#71717a" fontWeight="600">
              L
            </text>
          </g>
        </svg>
      </div>

      {/* Sub-tabs: Shoulder Pos | Arms | Torso | Legs */}
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[11px] font-medium">
        {(
          [
            ['shoulderPos', lang === 'vi' ? 'Vị trí vai' : 'Clavicle'],
            ['armRot', lang === 'vi' ? 'Cánh tay' : 'Arms'],
            ['torso', lang === 'vi' ? 'Thân' : 'Torso'],
            ['legs', lang === 'vi' ? 'Chân' : 'Legs'],
          ] as Array<[JointTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => handleTabChange(id)}
            className={`py-1 rounded-md transition-colors cursor-pointer ${
              tab === id ? 'bg-neutral-950 text-white shadow-2xs' : 'text-neutral-600 hover:text-neutral-950'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* L / R side picker + Mirror toggle (shown for Clavicle, Arms, Legs) */}
      {tab !== 'torso' && (
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-md border border-neutral-200 p-0.5 bg-neutral-50 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => handleSideChange('left')}
              className={`px-2.5 py-0.5 rounded transition-colors cursor-pointer ${
                activeSide === 'left' ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
              }`}
            >
              {t(lang, 'left')} (L)
            </button>
            <button
              type="button"
              onClick={() => handleSideChange('right')}
              className={`px-2.5 py-0.5 rounded transition-colors cursor-pointer ${
                activeSide === 'right' ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
              }`}
            >
              {t(lang, 'right')} (R)
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-neutral-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={mirrorLR}
              onChange={(e) => setMirrorLR(e.target.checked)}
              className="rounded border-neutral-300 accent-neutral-950 cursor-pointer"
            />
            {t(lang, 'syncShoulders')}
          </label>
        </div>
      )}

      {/* Sliders per active tab */}
      {tab === 'shoulderPos' && (
        <div className="space-y-2.5">
          <SliderRow
            label={t(lang, 'elevation')}
            value={activeArm.shoulderPos.elevation}
            min={-5}
            max={8}
            step={0.5}
            unit="cm"
            onChange={(v) => updateShoulderPos({ elevation: v })}
          />
          <SliderRow
            label={t(lang, 'protraction')}
            value={activeArm.shoulderPos.protraction}
            min={-6}
            max={6}
            step={0.5}
            unit="cm"
            onChange={(v) => updateShoulderPos({ protraction: v })}
          />
          <SliderRow
            label={t(lang, 'shoulderWidth')}
            value={activeArm.shoulderPos.width}
            min={-4}
            max={5}
            step={0.5}
            unit="cm"
            onChange={(v) => updateShoulderPos({ width: v })}
          />
        </div>
      )}

      {tab === 'armRot' && (
        <div className="space-y-2.5">
          <SliderRow
            label={t(lang, 'raiseFront')}
            value={activeArm.shoulderRaiseFront}
            min={-50}
            max={175}
            step={1}
            unit="°"
            onChange={(v) => updateArmAngles({ shoulderRaiseFront: v })}
          />
          <SliderRow
            label={t(lang, 'raiseSide')}
            value={activeArm.shoulderRaiseSide}
            min={-15}
            max={170}
            step={1}
            unit="°"
            onChange={(v) => updateArmAngles({ shoulderRaiseSide: v })}
          />
          <SliderRow
            label={t(lang, 'inwardTurn')}
            value={activeArm.shoulderInwardTurn}
            min={-80}
            max={80}
            step={1}
            unit="°"
            onChange={(v) => updateArmAngles({ shoulderInwardTurn: v })}
          />
          <SliderRow
            label={t(lang, 'elbowBend')}
            value={activeArm.elbowBend}
            min={0}
            max={145}
            step={1}
            unit="°"
            onChange={(v) => updateArmAngles({ elbowBend: v })}
          />
          <SliderRow
            label={t(lang, 'pronation')}
            value={activeArm.elbowPronation}
            min={-80}
            max={90}
            step={1}
            unit="°"
            onChange={(v) => updateArmAngles({ elbowPronation: v })}
          />
        </div>
      )}

      {tab === 'torso' && (
        <div className="space-y-2.5">
          <SliderRow
            label={t(lang, 'chestBend')}
            value={pose.torso.bend}
            min={-35}
            max={60}
            step={1}
            unit="°"
            onChange={(v) => onChangePose({ ...pose, torso: { ...pose.torso, bend: v } })}
          />
          <SliderRow
            label={t(lang, 'sideBend')}
            value={pose.torso.sideBend}
            min={-35}
            max={35}
            step={1}
            unit="°"
            onChange={(v) => onChangePose({ ...pose, torso: { ...pose.torso, sideBend: v } })}
          />
          <SliderRow
            label={t(lang, 'twist')}
            value={pose.torso.twist}
            min={-55}
            max={55}
            step={1}
            unit="°"
            onChange={(v) => onChangePose({ ...pose, torso: { ...pose.torso, twist: v } })}
          />
          <SliderRow
            label={t(lang, 'pelvisSide')}
            value={pose.pelvis.sideBend}
            min={-20}
            max={20}
            step={1}
            unit="°"
            onChange={(v) => onChangePose({ ...pose, pelvis: { ...pose.pelvis, sideBend: v } })}
          />
        </div>
      )}

      {tab === 'legs' && (
        <div className="space-y-2.5">
          <SliderRow
            label={t(lang, 'hipFront')}
            value={activeSide === 'left' ? pose.leftLeg.hipRaiseFront : pose.rightLeg.hipRaiseFront}
            min={-35}
            max={110}
            step={1}
            unit="°"
            onChange={(v) => updateLegAngles('hipRaiseFront', v)}
          />
          <SliderRow
            label={t(lang, 'hipSide')}
            value={activeSide === 'left' ? pose.leftLeg.hipRaiseSide : pose.rightLeg.hipRaiseSide}
            min={-10}
            max={55}
            step={1}
            unit="°"
            onChange={(v) => updateLegAngles('hipRaiseSide', v)}
          />
          <SliderRow
            label={t(lang, 'kneeBend')}
            value={activeSide === 'left' ? pose.leftLeg.kneeBend : pose.rightLeg.kneeBend}
            min={0}
            max={135}
            step={1}
            unit="°"
            onChange={(v) => updateLegAngles('kneeBend', v)}
          />
        </div>
      )}
    </div>
  );
};

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (value: number) => void;
}

export const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  onChange,
}) => {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[12px]">
        <span className="text-neutral-700">{label}</span>
        <span className="font-mono-num text-[11px] text-neutral-500">
          {value > 0 && min < 0 ? `+${value}` : value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider"
        style={{
          background: `linear-gradient(to right, #171717 0%, #171717 ${pct}%, #e5e7eb ${pct}%, #e5e7eb 100%)`,
        }}
      />
    </div>
  );
};
