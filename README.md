# GarmentSimulator

An interactive 3D traditional clothing, cloth-fold physics, and hand-pose reference studio for artists, illustrators, and character designers — inspired by [HandRef](https://handref.top/).

## Key Features

### 1. Traditional & Historical Garment Library (Real-Time XPBD Cloth Physics)
- **Nhật Bình (Áo Nhật Bình)** — Nguyễn Dynasty royal robe with wide rectangular embroidered collar, open front drape, inner silk skirt, and broad banded sleeves (*ngũ sắc*).
- **Áo Dài** — Vietnamese fitted raglan tunic with optional standing Mandarin collar, independently fluttering front & back split panels (*tà trước / tà sau*), and wide flowing silk trousers.
- **Yukata** — Japanese summer cotton robe with Y-collar (*eri*), rectangular *tamoto* sleeves, and flat *hanhaba obi*.
- **Kimono (Furisode)** — Formal silk kimono with dramatic hanging *furisode* sleeves, structured *fukuro obi*, *obijime* cord, and sculpted back knot.
- **Hanbok** — Korean cropped *jeogori* jacket with curved *baerae* sleeves, white *dongjeong* collar, fluttering *goreum* chest ribbons, and voluminous high-waisted pleated *chima* skirt.
- **Hanfu (Ruqun)** — Cross-collar *jiaoling* blouse with sweeping *guangxiu* wide sleeves, pleated high-waisted maxi skirt, waist tie ribbons, and floating *pibo* silk shawl.
- **Victorian Dress** — 19th-century corseted bodice, leg-of-mutton puff sleeves, tiered bustle overskirt, and full crinoline bell dome.
- **Grecian Chiton** — Shoulder-pinned draped linen with cascading *apoptygma* waterfall folds.
- **Shoulder Cloak & Tunic** — Sweeping clavicle-anchored mantle that reacts dramatically to shoulder posture.

### 2. Modern Clothing & Articulated 3D Hands
- **Modern Wardrobe**: Button-up Shirt (cut, fit, long/short sleeves, individual buttons 1–7), Trench Coat, Down Jacket, Pleated Skirt, Long Skirt, and Wide Trousers.
- **Articulated 3D Hands**: One or both hands, Left/Right, `Realistic` / `BJD` / `Planar` styles, boniness control, skin swatches, 16 pose presets, and per-finger joint fine-tuning.

### 3. Dedicated Shoulder Position Controls (Clavicle & Girdle Offsets)
- Adjust **Shoulder Elevation (Shrug)** (`-5` to `+8 cm`), **Protraction (Forward/Back)** (`-6` to `+6 cm`), and **Shoulder Width** (`-4` to `+5 cm`) independently for Left & Right shoulders or symmetrically with **Mirror L/R**.
- Includes a live anatomical clavicle diagram in the sidebar plus interactive **3D Amber Shoulder Diamond Handles** in `Joints` mode.
- Cloth shoulder seams, collars, and sleeves are dynamically blended between neck and clavicle bones, producing realistic diagonal tension folds immediately as shoulders move.

### 4. Artist Studio Tools
- **Interactive Pull Fabric** mode to tug cloth directly in 3D space.
- **Directional Wind** & **Freeze Cloth** toggle.
- **Save / Load Folds** (`.json` snapshots).
- **Shading Modes**: `Default` studio lighting, `Notan` (two-value shadow study with threshold slider), and `Line art` (real-time normal + depth Sobel contour & fold-crease ink rendering).
- **Interactive 3D Light-Box Widget** with 6 studio lighting presets (`Rembrandt`, `Side`, `Front`, `Top`, `Under`, `Backlight`) and intensity controls.
- **PNG Capture** and bilingual **English / Tiếng Việt** UI.

## Getting Started

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Tech Stack
- **React 19** + **TypeScript** + **Vite**
- **Three.js** (WebGL2 + custom GLSL Notan & Sobel Line-Art shaders)
- Custom typed-array **XPBD (Extended Position Based Dynamics)** real-time cloth simulation engine
- **Tailwind CSS v4** + **Lucide Icons**
