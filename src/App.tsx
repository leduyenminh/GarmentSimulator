import React, { useRef, useState } from 'react';
import {
  BodyPose,
  GarmentId,
  GarmentOptions,
  HandState,
  Language,
  LightingSettings,
  SavedFoldsPayload,
  ShadingSettings,
  SubjectMode,
  ViewSettings,
  WindSettings,
} from './types/simulator';
import { getGarmentById } from './data/garments';
import {
  BODY_POSE_PRESETS,
  createDefaultPose,
  HAND_POSE_PRESETS,
  LIGHTING_PRESETS,
  SKIN_SWATCHES,
} from './data/poses';
import { TopBar } from './components/TopBar';
import { Viewport3D, ViewportHandle } from './components/Viewport3D';
import { RightSidebar } from './components/RightSidebar';
import { AboutModal } from './components/AboutModal';
import { JointGizmoId } from './engine/mannequinRig';
import { SelectedHandJoint } from './engine/handBuilder';

const BASE_GARMENT_OPTIONS: GarmentOptions = {
  cut: 'womens',
  fit: 'regular',
  sleeveLength: 'long',
  sleeveFullness: 1.1,
  skirtLength: 85,
  skirtVolume: 1.1,
  collarStyle: 'traditional',
  unbuttoned: [false, false, false, false, false, false, false],
  showAccessory: true,
  stiffness: 0.2,
  creases: 0.45,
  colorMode: 'authentic',
  customColor: '#c95c50',
};

export function App() {
  const viewportRef = useRef<ViewportHandle | null>(null);

  const [lang, setLang] = useState<Language>('en');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [subject, setSubject] = useState<SubjectMode>('traditional');
  const [garmentId, setGarmentId] = useState<GarmentId>('nhat_binh');
  const [clothBuildVersion, setClothBuildVersion] = useState(0);

  const [garmentOptions, setGarmentOptions] = useState<GarmentOptions>(() => ({
    ...BASE_GARMENT_OPTIONS,
    ...getGarmentById('nhat_binh').defaults,
  }));

  const [activePosePreset, setActivePosePreset] = useState<string>('stand');
  const [pose, setPose] = useState<BodyPose>(() => createDefaultPose());
  const [selectedJoint, setSelectedJoint] = useState<JointGizmoId>('leftShoulderPos');
  const [selectedHandJoint, setSelectedHandJoint] = useState<SelectedHandJoint>({
    side: 'right',
    finger: 'index',
    joint: 'mid',
  });

  const [wind, setWind] = useState<WindSettings>({
    speed: 0,
    direction: 'right',
    freeze: false,
  });

  const [shading, setShading] = useState<ShadingSettings>({
    mode: 'default',
    notanThreshold: 0.42,
    lineWidth: 1.5,
    lineThreshold: 14,
    shadeUnderLines: false,
  });

  const [lighting, setLighting] = useState<LightingSettings>({
    preset: 'rembrandt',
    azimuth: LIGHTING_PRESETS.rembrandt.azimuth,
    elevation: LIGHTING_PRESETS.rembrandt.elevation,
    keyIntensity: LIGHTING_PRESETS.rembrandt.key,
    ambientIntensity: LIGHTING_PRESETS.rembrandt.ambient,
    rimIntensity: LIGHTING_PRESETS.rembrandt.rim,
  });

  const [view, setView] = useState<ViewSettings>({
    perspective: 35,
    background: '#f2f3f5',
    showJoints: false,
  });

  const [handState, setHandState] = useState<HandState>(() => ({
    count: 'one',
    activeSide: 'right',
    style: 'realistic',
    boniness: 30,
    skinColor: SKIN_SWATCHES[0],
    leftPreset: 'relaxed',
    rightPreset: 'relaxed',
    leftJoints: JSON.parse(JSON.stringify(HAND_POSE_PRESETS[0].joints)),
    rightJoints: JSON.parse(JSON.stringify(HAND_POSE_PRESETS[0].joints)),
  }));

  const handleSubjectChange = (next: SubjectMode) => {
    setSubject(next);
    if (next === 'traditional') {
      handleSelectGarment('nhat_binh');
    } else if (next === 'tops') {
      handleSelectGarment('nhat_binh_top');
    } else if (next === 'bottoms') {
      handleSelectGarment('hanfu_mamianqun');
    }
  };

  const handleSelectGarment = (id: GarmentId) => {
    const meta = getGarmentById(id);
    setGarmentId(id);
    setGarmentOptions((prev) => ({
      ...BASE_GARMENT_OPTIONS,
      colorMode: prev.colorMode,
      customColor: prev.customColor,
      ...meta.defaults,
    }));
    setClothBuildVersion((v) => v + 1);
  };

  const handleChangeGarmentOptions = (
    patch: Partial<GarmentOptions>,
    rebuildCloth = false,
  ) => {
    setGarmentOptions((prev) => ({ ...prev, ...patch }));
    if (rebuildCloth) {
      setClothBuildVersion((v) => v + 1);
    }
  };

  const handleSelectPosePreset = (presetId: string) => {
    const found = BODY_POSE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePosePreset(presetId);
    setPose(JSON.parse(JSON.stringify(found.pose)));
  };

  const handleManualPoseChange = (next: BodyPose) => {
    setActivePosePreset('');
    setPose(next);
  };

  const handleResetPose = () => {
    setActivePosePreset('stand');
    setPose(createDefaultPose());
  };

  const handleLoadSavedPayload = (payload: SavedFoldsPayload) => {
    const meta = getGarmentById(payload.garmentId);
    setSubject(meta.category);
    setGarmentId(payload.garmentId);
    setGarmentOptions(payload.options);
    setPose(payload.pose);
    setWind(payload.wind);
    setActivePosePreset('');
    setClothBuildVersion((v) => v + 1);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white">
      <TopBar
        lang={lang}
        onLangChange={setLang}
        subject={subject}
        onSubjectChange={handleSubjectChange}
        onOpenAbout={() => setAboutOpen(true)}
      />

      <main className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        <Viewport3D
          ref={viewportRef}
          lang={lang}
          subject={subject}
          garmentId={garmentId}
          garmentOptions={garmentOptions}
          clothBuildVersion={clothBuildVersion}
          pose={pose}
          selectedJoint={selectedJoint}
          onSelectJoint={setSelectedJoint}
          onChangePose={handleManualPoseChange}
          wind={wind}
          shading={shading}
          lighting={lighting}
          view={view}
          onToggleJoints={() => setView((v) => ({ ...v, showJoints: !v.showJoints }))}
          handState={handState}
          onChangeHandState={setHandState}
          selectedHandJoint={selectedHandJoint}
          onSelectHandJoint={setSelectedHandJoint}
          onLoadSavedPayload={handleLoadSavedPayload}
        />

        <RightSidebar
          lang={lang}
          subject={subject}
          garmentId={garmentId}
          onSelectGarment={handleSelectGarment}
          garmentOptions={garmentOptions}
          onChangeGarmentOptions={handleChangeGarmentOptions}
          onRedrape={() => viewportRef.current?.redrape()}
          activePosePreset={activePosePreset}
          pose={pose}
          selectedJoint={selectedJoint}
          onSelectJoint={setSelectedJoint}
          onSelectPosePreset={handleSelectPosePreset}
          onChangePose={handleManualPoseChange}
          onResetPose={handleResetPose}
          wind={wind}
          onChangeWind={(p) => setWind((w) => ({ ...w, ...p }))}
          shading={shading}
          onChangeShading={(p) => setShading((s) => ({ ...s, ...p }))}
          lighting={lighting}
          onChangeLighting={(p) => setLighting((l) => ({ ...l, ...p }))}
          view={view}
          onChangeView={(p) => setView((v) => ({ ...v, ...p }))}
          handState={handState}
          selectedHandJoint={selectedHandJoint}
          onSelectHandJoint={setSelectedHandJoint}
          onChangeHandState={setHandState}
        />
      </main>

      <AboutModal lang={lang} open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}

export default App;
