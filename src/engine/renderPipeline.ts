import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { LightingSettings, ShadingSettings, SubjectMode } from '../types/simulator';

const DEG2RAD = Math.PI / 180;

// Custom Notan (Two-Value Artist Lighting Study) Override Material
const NOTAN_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldNormal;
  void main() {
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const NOTAN_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uLightDir;
  uniform float uThreshold;
  varying vec3 vWorldNormal;
  void main() {
    vec3 n = normalize(vWorldNormal);
    if (!gl_FrontFacing) n = -n;
    float ndl = dot(n, normalize(uLightDir)) * 0.5 + 0.5;
    float lit = step(uThreshold, ndl);
    vec3 shadowCol = vec3(0.10, 0.10, 0.11);
    vec3 lightCol  = vec3(0.96, 0.95, 0.93);
    gl_FragColor = vec4(mix(shadowCol, lightCol, lit), 1.0);
  }
`;

// Packed Normal + Linear Depth Material for crisp Sobel Line-Art extraction
const NORMAL_DEPTH_VERTEX = /* glsl */ `
  varying vec3 vViewNormal;
  varying float vDepth;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalize(normalMatrix * normal);
    vDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const NORMAL_DEPTH_FRAGMENT = /* glsl */ `
  uniform float uFar;
  varying vec3 vViewNormal;
  varying float vDepth;
  void main() {
    vec3 n = normalize(vViewNormal);
    if (!gl_FrontFacing) n = -n;
    float d = clamp(vDepth / uFar, 0.0, 1.0);
    gl_FragColor = vec4(n * 0.5 + 0.5, d);
  }
`;

// Fullscreen Line-Art Composite Post-Process (Sobel on Normals + Depth!)
const LINEART_POST_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const LINEART_POST_FRAGMENT = /* glsl */ `
  uniform sampler2D tColor;
  uniform sampler2D tNormalDepth;
  uniform vec2 uResolution;
  uniform float uLineWidth;
  uniform float uThreshold;
  uniform float uShadeUnder;
  uniform vec3 uBgColor;
  varying vec2 vUv;

  void main() {
    vec2 texel = (uLineWidth / uResolution);

    vec4 c  = texture2D(tNormalDepth, vUv);
    vec4 n0 = texture2D(tNormalDepth, vUv + vec2(-texel.x, -texel.y));
    vec4 n1 = texture2D(tNormalDepth, vUv + vec2( 0.0,     -texel.y));
    vec4 n2 = texture2D(tNormalDepth, vUv + vec2( texel.x, -texel.y));
    vec4 n3 = texture2D(tNormalDepth, vUv + vec2(-texel.x,  0.0));
    vec4 n5 = texture2D(tNormalDepth, vUv + vec2( texel.x,  0.0));
    vec4 n6 = texture2D(tNormalDepth, vUv + vec2(-texel.x,  texel.y));
    vec4 n7 = texture2D(tNormalDepth, vUv + vec2( 0.0,      texel.y));
    vec4 n8 = texture2D(tNormalDepth, vUv + vec2( texel.x,  texel.y));

    // Sobel gradient on view normals (captures every cloth fold crease!)
    vec3 gxN = -n0.rgb - 2.0 * n3.rgb - n6.rgb + n2.rgb + 2.0 * n5.rgb + n8.rgb;
    vec3 gyN = -n0.rgb - 2.0 * n1.rgb - n2.rgb + n6.rgb + 2.0 * n7.rgb + n8.rgb;
    float edgeN = length(gxN) + length(gyN);

    // Sobel gradient on linear depth (captures crisp outer silhouettes & overlapping panels!)
    float gxD = -n0.a - 2.0 * n3.a - n6.a + n2.a + 2.0 * n5.a + n8.a;
    float gyD = -n0.a - 2.0 * n1.a - n2.a + n6.a + 2.0 * n7.a + n8.a;
    float edgeD = (abs(gxD) + abs(gyD)) * 18.0;

    float edge = max(edgeN * 0.52, edgeD);
    // Map slider threshold (3..60) -> sensitivity
    float thresh = mix(0.18, 1.45, (uThreshold - 3.0) / 57.0);
    float ink = smoothstep(thresh * 0.72, thresh * 1.15, edge);

    vec4 baseCol = texture2D(tColor, vUv);
    // Detect background pixel (alpha/depth == 0 in normalDepth)
    bool isBg = c.a < 0.0005;

    vec3 paperFill = mix(vec3(0.985, 0.982, 0.975), baseCol.rgb, uShadeUnder);
    vec3 surface = isBg ? uBgColor : paperFill;
    vec3 inkColor = vec3(0.09, 0.09, 0.10);

    gl_FragColor = vec4(mix(surface, inkColor, ink), 1.0);
  }
`;

export class StudioRenderPipeline {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly keyLight: THREE.DirectionalLight;
  public readonly rimLight: THREE.DirectionalLight;
  public readonly ambientLight: THREE.HemisphereLight;
  public readonly lightDirWorld = new THREE.Vector3(-1, 1, 1).normalize();

  private notanMat: THREE.ShaderMaterial;
  private normalDepthMat: THREE.ShaderMaterial;
  private colorTarget: THREE.WebGLRenderTarget;
  private normalDepthTarget: THREE.WebGLRenderTarget;
  private postScene: THREE.Scene;
  private postCamera: THREE.OrthographicCamera;
  private postMat: THREE.ShaderMaterial;
  private envRenderTarget: THREE.WebGLRenderTarget;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true, // Enables crisp PNG Capture anytime!
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#f2f3f5');

    // Soft studio softbox IBL (makes fabric sheen, fold depth & skin tones look photographic!)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.28;
    roomEnv.dispose();
    pmrem.dispose();

    // Studio 3-point lighting rig
    this.ambientLight = new THREE.HemisphereLight('#ffffff', '#c7c1b6', 0.40);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight('#fffaf2', 2.55);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.4;
    this.keyLight.shadow.camera.far = 11;
    this.keyLight.shadow.camera.left = -1.45;
    this.keyLight.shadow.camera.right = 1.45;
    this.keyLight.shadow.camera.top = 2.05;
    this.keyLight.shadow.camera.bottom = -0.3;
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.normalBias = 0.0045;
    this.keyLight.target.position.set(0, 0.95, 0);
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight('#eef4ff', 0.42);
    this.rimLight.target.position.set(0, 1.0, 0);
    this.scene.add(this.rimLight, this.rimLight.target);

    // Override Materials
    this.notanMat = new THREE.ShaderMaterial({
      vertexShader: NOTAN_VERTEX_SHADER,
      fragmentShader: NOTAN_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      uniforms: {
        uLightDir: { value: this.lightDirWorld.clone() },
        uThreshold: { value: 0.38 },
      },
    });

    this.normalDepthMat = new THREE.ShaderMaterial({
      vertexShader: NORMAL_DEPTH_VERTEX,
      fragmentShader: NORMAL_DEPTH_FRAGMENT,
      side: THREE.DoubleSide,
      uniforms: {
        uFar: { value: 10.0 },
      },
    });

    // Post-process render targets for Line Art mode
    this.colorTarget = new THREE.WebGLRenderTarget(1024, 768, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      samples: 4,
    });
    this.normalDepthTarget = new THREE.WebGLRenderTarget(1024, 768, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postMat = new THREE.ShaderMaterial({
      vertexShader: LINEART_POST_VERTEX,
      fragmentShader: LINEART_POST_FRAGMENT,
      uniforms: {
        tColor: { value: this.colorTarget.texture },
        tNormalDepth: { value: this.normalDepthTarget.texture },
        uResolution: { value: new THREE.Vector2(1024, 768) },
        uLineWidth: { value: 1.5 },
        uThreshold: { value: 14.0 },
        uShadeUnder: { value: 0.0 },
        uBgColor: { value: new THREE.Color('#f2f3f5') },
      },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat);
    this.postScene.add(quad);
  }

  public resize(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setSize(w, h, false);
    this.colorTarget.setSize(Math.floor(w * dpr), Math.floor(h * dpr));
    this.normalDepthTarget.setSize(Math.floor(w * dpr), Math.floor(h * dpr));
    this.postMat.uniforms.uResolution.value.set(w * dpr, h * dpr);
  }

  public applyLighting(
    lighting: LightingSettings,
    backgroundHex: string,
    subject: SubjectMode = 'traditional',
  ) {
    this.scene.background = new THREE.Color(backgroundHex);
    this.postMat.uniforms.uBgColor.value.set(backgroundHex);

    const az = lighting.azimuth * DEG2RAD;
    const el = lighting.elevation * DEG2RAD;
    const isHands = subject === 'hands';
    const radius = isHands ? 2.4 : 4.2;
    const targetY = isHands ? 1.14 : 0.95;

    // Dynamically tighten shadow frustum in Hands mode so finger shadows are razor-sharp!
    const cam = this.keyLight.shadow.camera;
    const desiredBound = isHands ? 0.72 : 1.45;
    if (Math.abs(cam.right - desiredBound) > 0.05) {
      cam.left = -desiredBound;
      cam.right = desiredBound;
      cam.top = isHands ? 0.85 : 2.05;
      cam.bottom = isHands ? -0.65 : -0.3;
      cam.updateProjectionMatrix();
    }

    this.keyLight.target.position.set(0, targetY, 0);
    this.rimLight.target.position.set(0, targetY, 0);

    const lx = Math.sin(az) * Math.cos(el);
    const ly = Math.sin(el);
    const lz = Math.cos(az) * Math.cos(el);

    this.lightDirWorld.set(lx, ly, lz).normalize();
    this.keyLight.position.set(lx * radius, targetY + ly * radius, lz * radius);
    this.keyLight.intensity = lighting.keyIntensity;

    // Rim light positioned roughly opposite key light
    this.rimLight.position.set(-lx * 3.2, targetY + 0.35 + Math.abs(ly) * 1.2, -lz * 3.2);
    this.rimLight.intensity = lighting.rimIntensity;

    this.ambientLight.intensity = lighting.ambientIntensity;
    this.scene.environmentIntensity = THREE.MathUtils.clamp(lighting.ambientIntensity * 0.55, 0.08, 0.75);
    this.notanMat.uniforms.uLightDir.value.copy(this.lightDirWorld);
  }

  public render(
    camera: THREE.PerspectiveCamera,
    shading: ShadingSettings,
    gizmoGroup?: THREE.Group,
  ) {
    const prevGizmoVis = gizmoGroup ? gizmoGroup.visible : false;

    if (shading.mode === 'default') {
      this.scene.overrideMaterial = null;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, camera);
      return;
    }

    if (shading.mode === 'notan') {
      if (gizmoGroup) gizmoGroup.visible = false;
      this.notanMat.uniforms.uThreshold.value = shading.notanThreshold;
      this.scene.overrideMaterial = this.notanMat;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, camera);
      this.scene.overrideMaterial = null;
      if (gizmoGroup && prevGizmoVis) {
        gizmoGroup.visible = true;
        this.renderer.autoClear = false;
        this.renderer.clearDepth();
        // Render only gizmo overlay cleanly on top
        this.renderer.render(gizmoGroup as unknown as THREE.Scene, camera);
        this.renderer.autoClear = true;
      }
      return;
    }

    // LINE ART MODE (Normal + Depth Sobel Contour + Fold Crease Shader)
    if (gizmoGroup) gizmoGroup.visible = false;

    // Pass 1: Standard lit color into colorTarget (used when Shade under lines is checked)
    this.scene.overrideMaterial = null;
    this.renderer.setRenderTarget(this.colorTarget);
    this.renderer.render(this.scene, camera);

    // Pass 2: Packed view normal + linear depth into normalDepthTarget (clear alpha=0 for bg detection)
    const prevBg = this.scene.background;
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);
    this.normalDepthMat.uniforms.uFar.value = 8.0;
    this.scene.overrideMaterial = this.normalDepthMat;
    this.renderer.setRenderTarget(this.normalDepthTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, camera);

    // Restore scene state
    this.scene.overrideMaterial = null;
    this.scene.background = prevBg;

    // Pass 3: Fullscreen Sobel composite to screen
    this.postMat.uniforms.uLineWidth.value = shading.lineWidth;
    this.postMat.uniforms.uThreshold.value = shading.lineThreshold;
    this.postMat.uniforms.uShadeUnder.value = shading.shadeUnderLines ? 0.85 : 0.0;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);

    // Restore gizmos on top if active
    if (gizmoGroup && prevGizmoVis) {
      gizmoGroup.visible = true;
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(gizmoGroup as unknown as THREE.Scene, camera);
      this.renderer.autoClear = true;
    }
  }

  public captureDataUrl(): string {
    return this.renderer.domElement.toDataURL('image/png');
  }

  public dispose() {
    this.colorTarget.dispose();
    this.normalDepthTarget.dispose();
    this.envRenderTarget.dispose();
    this.notanMat.dispose();
    this.normalDepthMat.dispose();
    this.postMat.dispose();
    this.renderer.dispose();
  }
}
