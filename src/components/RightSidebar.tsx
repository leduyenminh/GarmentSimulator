import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Shirt,
  Sun,
  Wind,
  Eye,
  Contrast,
  Sparkles,
  User,
} from 'lucide-react';
import {
  BodyPose,
  GarmentId,
  GarmentOptions,
  HandState,
  Language,
  LightingPreset,
  LightingSettings,
  ShadingMode,
  ShadingSettings,
  SubjectMode,
  ViewSettings,
  WindSettings,
} from '../types/simulator';
import { GARMENTS, getGarmentById } from '../data/garments';
import {
  BG_SWATCHES,
  BODY_POSE_PRESETS,
  LIGHTING_PRESETS,
  PoseCategory,
  SKIN_SWATCHES,
} from '../data/poses';
import { JointGizmoId } from '../engine/mannequinRig';
import { SelectedHandJoint } from '../engine/handBuilder';
import { t } from '../i18n/translations';
import { LightBoxWidget } from './LightBoxWidget';
import { ShoulderControlCard, SliderRow } from './ShoulderControlCard';
import { HandControls } from './HandControls';

interface RightSidebarProps {
  lang: Language;
  subject: SubjectMode;
  garmentId: GarmentId;
  onSelectGarment: (id: GarmentId) => void;
  garmentOptions: GarmentOptions;
  onChangeGarmentOptions: (patch: Partial<GarmentOptions>, rebuildCloth?: boolean) => void;
  onRedrape: () => void;
  activePosePreset: string;
  pose: BodyPose;
  selectedJoint: JointGizmoId;
  onSelectJoint: (id: JointGizmoId) => void;
  onSelectPosePreset: (presetId: string) => void;
  onChangePose: (next: BodyPose) => void;
  onResetPose: () => void;
  wind: WindSettings;
  onChangeWind: (patch: Partial<WindSettings>) => void;
  shading: ShadingSettings;
  onChangeShading: (patch: Partial<ShadingSettings>) => void;
  lighting: LightingSettings;
  onChangeLighting: (patch: Partial<LightingSettings>) => void;
  view: ViewSettings;
  onChangeView: (patch: Partial<ViewSettings>) => void;
  handState: HandState;
  selectedHandJoint: SelectedHandJoint;
  onSelectHandJoint: (sel: SelectedHandJoint) => void;
  onChangeHandState: (next: HandState) => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  lang,
  subject,
  garmentId,
  onSelectGarment,
  garmentOptions,
  onChangeGarmentOptions,
  onRedrape,
  activePosePreset,
  pose,
  selectedJoint,
  onSelectJoint,
  onSelectPosePreset,
  onChangePose,
  onResetPose,
  wind,
  onChangeWind,
  shading,
  onChangeShading,
  lighting,
  onChangeLighting,
  view,
  onChangeView,
  handState,
  selectedHandJoint,
  onSelectHandJoint,
  onChangeHandState,
}) => {
  const [intensityOpen, setIntensityOpen] = useState(false);
  const [poseCat, setPoseCat] = useState<PoseCategory>('all');

  const visibleGarments = GARMENTS.filter((g) => g.category === subject);
  const visiblePoses =
    poseCat === 'all'
      ? BODY_POSE_PRESETS
      : BODY_POSE_PRESETS.filter((p) => p.category === poseCat);
  const currentMeta = getGarmentById(garmentId);

  const applyLightingPreset = (preset: LightingPreset) => {
    const p = LIGHTING_PRESETS[preset];
    onChangeLighting({
      preset,
      azimuth: p.azimuth,
      elevation: p.elevation,
      keyIntensity: p.key,
      ambientIntensity: p.ambient,
      rimIntensity: p.rim,
    });
  };

  return (
    <aside className="w-full lg:w-[372px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-neutral-200 overflow-y-auto studio-scroll">
      <div className="p-4 space-y-5">
        {subject === 'hands' ? (
          <HandControls
            lang={lang}
            handState={handState}
            selectedHandJoint={selectedHandJoint}
            onSelectHandJoint={onSelectHandJoint}
            showJoints={view.showJoints}
            onChange={onChangeHandState}
          />
        ) : (
          <>
            {/* ===================== GARMENT SECTION ===================== */}
            <section className="space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Shirt className="w-4 h-4 text-neutral-700" />
                  <h2 className="text-[13px] font-semibold text-neutral-900">
                    {t(lang, 'garmentSection')}
                  </h2>
                </div>
                <span className="text-[11px] text-neutral-400 font-medium">
                  {currentMeta.origin}
                </span>
              </div>

              {/* Garment Selector Grid */}
              <div className="grid grid-cols-3 gap-1.5">
                {visibleGarments.map((g) => {
                  const active = g.id === garmentId;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => onSelectGarment(g.id)}
                      className={`px-2 py-1.5 rounded-lg border text-[11.5px] font-medium leading-tight text-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-neutral-950 border-neutral-950 text-white shadow-2xs'
                          : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50'
                      }`}
                    >
                      {lang === 'vi' ? g.nameVi : g.nameEn}
                    </button>
                  );
                })}
              </div>

              {/* Concise Artist Fold Note */}
              <div className="rounded-lg bg-neutral-50 border border-neutral-200/80 px-3 py-2 text-[11.5px] leading-relaxed text-neutral-600">
                <span className="font-semibold text-neutral-800 mr-1">
                  {t(lang, 'foldNotes')}:
                </span>
                {lang === 'vi' ? currentMeta.foldNoteVi : currentMeta.foldNoteEn}
              </div>

              {/* Dynamic Tailoring Controls per Garment */}
              <div className="space-y-3">
                {currentMeta.controls.cut && (
                  <div className="space-y-1">
                    <div className="text-[12px] text-neutral-600">{t(lang, 'cut')}</div>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
                      {(['womens', 'mens'] as const).map((cut) => (
                        <button
                          key={cut}
                          type="button"
                          onClick={() => onChangeGarmentOptions({ cut }, true)}
                          className={`py-1 rounded-md transition-colors cursor-pointer ${
                            garmentOptions.cut === cut
                              ? 'bg-white text-neutral-950 shadow-2xs'
                              : 'text-neutral-500'
                          }`}
                        >
                          {t(lang, cut)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {currentMeta.controls.fit && (
                  <div className="space-y-1">
                    <div className="text-[12px] text-neutral-600">{t(lang, 'fit')}</div>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
                      {(['slim', 'regular', 'loose'] as const).map((fit) => (
                        <button
                          key={fit}
                          type="button"
                          onClick={() => onChangeGarmentOptions({ fit }, true)}
                          className={`py-1 rounded-md transition-colors cursor-pointer ${
                            garmentOptions.fit === fit
                              ? 'bg-white text-neutral-950 shadow-2xs'
                              : 'text-neutral-500'
                          }`}
                        >
                          {t(lang, fit)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {currentMeta.controls.collarStyle && (
                  <div className="space-y-1">
                    <div className="text-[12px] text-neutral-600">{t(lang, 'collarStyle')}</div>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
                      {(['traditional', 'open'] as const).map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => onChangeGarmentOptions({ collarStyle: col }, true)}
                          className={`py-1 rounded-md transition-colors cursor-pointer ${
                            garmentOptions.collarStyle === col
                              ? 'bg-white text-neutral-950 shadow-2xs'
                              : 'text-neutral-500'
                          }`}
                        >
                          {col === 'traditional'
                            ? t(lang, 'traditionalCollar')
                            : t(lang, 'openCollar')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {currentMeta.controls.sleeveLength && (
                  <div className="space-y-1">
                    <div className="text-[12px] text-neutral-600">{t(lang, 'sleeves')}</div>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[12px] font-medium">
                      {(['long', 'short'] as const).map((sl) => (
                        <button
                          key={sl}
                          type="button"
                          onClick={() => onChangeGarmentOptions({ sleeveLength: sl }, true)}
                          className={`py-1 rounded-md transition-colors cursor-pointer ${
                            garmentOptions.sleeveLength === sl
                              ? 'bg-white text-neutral-950 shadow-2xs'
                              : 'text-neutral-500'
                          }`}
                        >
                          {t(lang, sl)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {currentMeta.controls.unbutton && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] text-neutral-600">{t(lang, 'unbutton')}</div>
                    <div className="grid grid-cols-7 gap-1">
                      {garmentOptions.unbuttoned.map((isOpen, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            const next = [...garmentOptions.unbuttoned];
                            next[idx] = !next[idx];
                            onChangeGarmentOptions({ unbuttoned: next }, true);
                          }}
                          className={`h-7 rounded-md border text-[11px] font-mono-num font-medium transition-colors cursor-pointer ${
                            isOpen
                              ? 'bg-neutral-950 border-neutral-950 text-white'
                              : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-300'
                          }`}
                        >
                          {idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {currentMeta.controls.sleeveFullness && (
                  <SliderRow
                    label={t(lang, 'sleeveFullness')}
                    value={Number(garmentOptions.sleeveFullness.toFixed(2))}
                    min={0.65}
                    max={1.45}
                    step={0.05}
                    unit="×"
                    onChange={(v) => onChangeGarmentOptions({ sleeveFullness: v }, true)}
                  />
                )}

                {currentMeta.controls.skirtLength && (
                  <SliderRow
                    label={t(lang, 'skirtLength')}
                    value={garmentOptions.skirtLength}
                    min={30}
                    max={100}
                    step={2}
                    unit="%"
                    onChange={(v) => onChangeGarmentOptions({ skirtLength: v }, true)}
                  />
                )}

                {currentMeta.controls.skirtVolume && (
                  <SliderRow
                    label={t(lang, 'skirtVolume')}
                    value={Number(garmentOptions.skirtVolume.toFixed(2))}
                    min={0.6}
                    max={1.55}
                    step={0.05}
                    unit="×"
                    onChange={(v) => onChangeGarmentOptions({ skirtVolume: v }, true)}
                  />
                )}

                {currentMeta.controls.accessory && (
                  <label className="flex items-center justify-between gap-2 text-[12px] text-neutral-700 cursor-pointer select-none pt-0.5">
                    <span>
                      {lang === 'vi'
                        ? currentMeta.controls.accessoryLabelVi ?? t(lang, 'accessoryToggle')
                        : currentMeta.controls.accessoryLabelEn ?? t(lang, 'accessoryToggle')}
                    </span>
                    <input
                      type="checkbox"
                      checked={garmentOptions.showAccessory}
                      onChange={(e) =>
                        onChangeGarmentOptions({ showAccessory: e.target.checked }, true)
                      }
                      className="rounded border-neutral-300 accent-neutral-950 cursor-pointer"
                    />
                  </label>
                )}

                {/* Stiffness & Creases (HandRef exact parity!) */}
                <div className="space-y-2.5 pt-1">
                  <div>
                    <SliderRow
                      label={t(lang, 'stiffness')}
                      value={Number(garmentOptions.stiffness.toFixed(1))}
                      min={-2}
                      max={2}
                      step={0.1}
                      onChange={(v) => onChangeGarmentOptions({ stiffness: v }, false)}
                    />
                    <div className="flex justify-between text-[10px] text-neutral-400 mt-0.5">
                      <span>{t(lang, 'soft')}</span>
                      <span>{t(lang, 'crisp')}</span>
                    </div>
                  </div>

                  <div>
                    <SliderRow
                      label={t(lang, 'creases')}
                      value={Number(garmentOptions.creases.toFixed(2))}
                      min={0}
                      max={1}
                      step={0.05}
                      onChange={(v) => onChangeGarmentOptions({ creases: v }, false)}
                    />
                    <div className="flex justify-between text-[10px] text-neutral-400 mt-0.5">
                      <span>{t(lang, 'round')}</span>
                      <span>{t(lang, 'sharp')}</span>
                    </div>
                  </div>
                </div>

                {/* Fabric Color Palette (Studio Neutral Clay vs Authentic Cultural Colors vs Custom) */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[12px] text-neutral-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-neutral-500" />
                      {t(lang, 'colorPalette')}
                    </span>
                    {garmentOptions.colorMode === 'custom' && (
                      <input
                        type="color"
                        value={garmentOptions.customColor}
                        onChange={(e) =>
                          onChangeGarmentOptions({ customColor: e.target.value }, false)
                        }
                        className="w-6 h-5 rounded border border-neutral-300 cursor-pointer"
                      />
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[11.5px] font-medium">
                    {(
                      [
                        ['authentic', t(lang, 'authenticColor')],
                        ['studio', t(lang, 'studioNeutral')],
                        ['custom', t(lang, 'customColor')],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeGarmentOptions({ colorMode: mode }, false)}
                        className={`py-1 rounded-md transition-colors cursor-pointer ${
                          garmentOptions.colorMode === mode
                            ? 'bg-white text-neutral-950 shadow-2xs'
                            : 'text-neutral-500'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onRedrape}
                  className="w-full h-8 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-[12px] font-medium text-neutral-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {t(lang, 'redrape')}
                </button>
              </div>
            </section>

            <hr className="border-neutral-200" />

            {/* ===================== TYPICAL POSES QUICK SETUP ===================== */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-neutral-700" />
                  <h2 className="text-[13px] font-semibold text-neutral-900">
                    {t(lang, 'poseSection')}
                  </h2>
                </div>
                <span className="text-[11px] text-neutral-400">
                  {visiblePoses.length} {lang === 'vi' ? 'mẫu' : 'presets'}
                </span>
              </div>

              {/* Quick Pose Category Pills */}
              <div className="grid grid-cols-5 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[10.5px] font-medium">
                {(
                  [
                    ['all', lang === 'vi' ? 'Tất cả' : 'All'],
                    ['standing', lang === 'vi' ? 'Đứng' : 'Stand'],
                    ['expressive', lang === 'vi' ? 'Biểu cảm' : 'Express'],
                    ['action', lang === 'vi' ? 'Động' : 'Action'],
                    ['seated', lang === 'vi' ? 'Ngồi' : 'Sit'],
                  ] as Array<[PoseCategory, string]>
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setPoseCat(cat)}
                    className={`py-1 rounded-md transition-colors cursor-pointer ${
                      poseCat === cat
                        ? 'bg-white text-neutral-950 shadow-2xs'
                        : 'text-neutral-500 hover:text-neutral-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {visiblePoses.map((p) => {
                  const active = activePosePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectPosePreset(p.id)}
                      className={`h-8 px-2 rounded-lg border text-[11.5px] font-medium truncate transition-colors cursor-pointer ${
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
            </section>

            <hr className="border-neutral-200" />

            {/* ===================== SHOULDER POSITION & JOINTS ===================== */}
            <ShoulderControlCard
              lang={lang}
              pose={pose}
              selectedJoint={selectedJoint}
              onSelectJoint={onSelectJoint}
              onChangePose={onChangePose}
              onResetPose={onResetPose}
            />

            <hr className="border-neutral-200" />

            {/* ===================== WIND SECTION ===================== */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wind className="w-4 h-4 text-neutral-700" />
                  <h2 className="text-[13px] font-semibold text-neutral-900">
                    {t(lang, 'windSection')}
                  </h2>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-neutral-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={wind.freeze}
                    onChange={(e) => onChangeWind({ freeze: e.target.checked })}
                    className="rounded border-neutral-300 accent-neutral-950 cursor-pointer"
                  />
                  {t(lang, 'freezeCloth')}
                </label>
              </div>

              <div>
                <SliderRow
                  label={t(lang, 'windSpeed')}
                  value={wind.speed}
                  min={0}
                  max={6}
                  step={0.5}
                  onChange={(v) => onChangeWind({ speed: v })}
                />
                <div className="flex justify-between text-[10px] text-neutral-400 mt-0.5">
                  <span>{t(lang, 'calm')}</span>
                  <span>{t(lang, 'strong')}</span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[12px] text-neutral-600">{t(lang, 'windFrom')}</div>
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-neutral-100 p-0.5 text-[11.5px] font-medium">
                  {(['front', 'left', 'back', 'right'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => onChangeWind({ direction: dir })}
                      className={`py-1 rounded-md transition-colors cursor-pointer ${
                        wind.direction === dir
                          ? 'bg-white text-neutral-950 shadow-2xs'
                          : 'text-neutral-500'
                      }`}
                    >
                      {t(lang, dir)}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </>
        )}

        <hr className="border-neutral-200" />

        {/* ===================== SHADING SECTION (All Modes) ===================== */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Contrast className="w-4 h-4 text-neutral-700" />
            <h2 className="text-[13px] font-semibold text-neutral-900">
              {t(lang, 'shadingSection')}
            </h2>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['default', t(lang, 'shadingDefault')],
                ['notan', t(lang, 'shadingNotan')],
                ['lineart', t(lang, 'shadingLineArt')],
              ] as Array<[ShadingMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeShading({ mode })}
                className={`h-8 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer ${
                  shading.mode === mode
                    ? 'bg-neutral-950 border-neutral-950 text-white'
                    : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {subject === 'hands' && shading.mode === 'default' && (
            <div className="space-y-1.5">
              <div className="text-[12px] text-neutral-600">{t(lang, 'skinTone')}</div>
              <div className="grid grid-cols-4 gap-2">
                {SKIN_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Skin ${hex}`}
                    onClick={() => onChangeHandState({ ...handState, skinColor: hex })}
                    className={`h-7 rounded-lg border transition-all cursor-pointer ${
                      handState.skinColor === hex
                        ? 'ring-2 ring-neutral-950 ring-offset-1 border-neutral-900'
                        : 'border-neutral-200'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          )}

          {shading.mode === 'notan' && (
            <div>
              <SliderRow
                label={t(lang, 'shadowThreshold')}
                value={Number(shading.notanThreshold.toFixed(2))}
                min={0.05}
                max={0.88}
                step={0.01}
                onChange={(v) => onChangeShading({ notanThreshold: v })}
              />
              <div className="flex justify-between text-[10px] text-neutral-400 mt-0.5">
                <span>{t(lang, 'less')}</span>
                <span>{t(lang, 'more')}</span>
              </div>
            </div>
          )}

          {shading.mode === 'lineart' && (
            <div className="space-y-2.5">
              <SliderRow
                label={t(lang, 'lineWidth')}
                value={shading.lineWidth}
                min={0.5}
                max={4.5}
                step={0.25}
                unit="px"
                onChange={(v) => onChangeShading({ lineWidth: v })}
              />
              <div>
                <SliderRow
                  label={t(lang, 'lineThreshold')}
                  value={shading.lineThreshold}
                  min={3}
                  max={60}
                  step={1}
                  onChange={(v) => onChangeShading({ lineThreshold: v })}
                />
                <div className="flex justify-between text-[10px] text-neutral-400 mt-0.5">
                  <span>{t(lang, 'more')}</span>
                  <span>{t(lang, 'fewer')}</span>
                </div>
              </div>
              <label className="flex items-center gap-2 text-[12px] text-neutral-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={shading.shadeUnderLines}
                  onChange={(e) => onChangeShading({ shadeUnderLines: e.target.checked })}
                  className="rounded border-neutral-300 accent-neutral-950 cursor-pointer"
                />
                {t(lang, 'shadeUnderLines')}
              </label>
            </div>
          )}
        </section>

        <hr className="border-neutral-200" />

        {/* ===================== LIGHTING SECTION ===================== */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Sun className="w-4 h-4 text-neutral-700" />
            <h2 className="text-[13px] font-semibold text-neutral-900">
              {t(lang, 'lightingSection')}
            </h2>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(Object.keys(LIGHTING_PRESETS) as LightingPreset[]).map((key) => {
              const active = lighting.preset === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyLightingPreset(key)}
                  className={`h-7 rounded-lg border text-[11.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-neutral-950 border-neutral-950 text-white'
                      : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-300'
                  }`}
                >
                  {lang === 'vi' ? LIGHTING_PRESETS[key].labelVi : LIGHTING_PRESETS[key].labelEn}
                </button>
              );
            })}
          </div>

          <LightBoxWidget
            azimuth={lighting.azimuth}
            elevation={lighting.elevation}
            onChange={(az, el) =>
              onChangeLighting({ preset: 'custom', azimuth: az, elevation: el })
            }
          />

          <div className="rounded-lg border border-neutral-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setIntensityOpen((v) => !v)}
              className="w-full px-3 py-2 flex items-center justify-between text-[12px] font-medium text-neutral-700 hover:bg-neutral-50 cursor-pointer"
            >
              <span>{t(lang, 'intensity')}</span>
              {intensityOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-neutral-400" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-neutral-400" />
              )}
            </button>
            {intensityOpen && (
              <div className="p-3 pt-1 border-t border-neutral-100 space-y-2.5">
                <SliderRow
                  label={t(lang, 'keyLight')}
                  value={lighting.keyIntensity}
                  min={0}
                  max={6}
                  step={0.1}
                  onChange={(v) => onChangeLighting({ keyIntensity: v })}
                />
                <SliderRow
                  label={t(lang, 'ambient')}
                  value={lighting.ambientIntensity}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(v) => onChangeLighting({ ambientIntensity: v })}
                />
                <SliderRow
                  label={t(lang, 'rimLight')}
                  value={lighting.rimIntensity}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(v) => onChangeLighting({ rimIntensity: v })}
                />
              </div>
            )}
          </div>
        </section>

        <hr className="border-neutral-200" />

        {/* ===================== VIEW SECTION ===================== */}
        <section className="space-y-3 pb-4">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-neutral-700" />
            <h2 className="text-[13px] font-semibold text-neutral-900">
              {t(lang, 'viewSection')}
            </h2>
          </div>

          <div>
            <SliderRow
              label={t(lang, 'perspective')}
              value={view.perspective}
              min={8}
              max={100}
              step={1}
              onChange={(v) => onChangeView({ perspective: v })}
            />
            <div className="flex justify-between text-[10px] text-neutral-400 mt-0.5">
              <span>{t(lang, 'telephoto')}</span>
              <span>{t(lang, 'wide')}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[12px] text-neutral-600">{t(lang, 'background')}</div>
            <div className="grid grid-cols-4 gap-2">
              {BG_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Background ${hex}`}
                  onClick={() => onChangeView({ background: hex })}
                  className={`h-7 rounded-lg border transition-all cursor-pointer ${
                    view.background === hex
                      ? 'ring-2 ring-neutral-950 ring-offset-1 border-neutral-900'
                      : 'border-neutral-300'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
};
