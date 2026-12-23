import { GarmentId, GarmentOptions } from '../types/simulator';

export interface GarmentPalette {
  primary: string;
  secondary: string;
  accent: string;
  trim: string;
}

export interface GarmentMetadata {
  id: GarmentId;
  category: 'traditional' | 'tops' | 'bottoms';
  nameEn: string;
  nameVi: string;
  origin: string;
  foldNoteEn: string;
  foldNoteVi: string;
  studioPalette: GarmentPalette;
  authenticPalette: GarmentPalette;
  controls: {
    cut?: boolean;
    fit?: boolean;
    sleeveLength?: boolean;
    sleeveFullness?: boolean;
    skirtLength?: boolean;
    skirtVolume?: boolean;
    collarStyle?: boolean;
    unbutton?: boolean;
    accessory?: boolean;
    accessoryLabelEn?: string;
    accessoryLabelVi?: string;
  };
  defaults: Partial<GarmentOptions>;
}

const STUDIO_CREAM: GarmentPalette = {
  primary: '#eae6de',
  secondary: '#dfd8ce',
  accent: '#d0c7ba',
  trim: '#c8beae',
};

export const GARMENTS: GarmentMetadata[] = [
  // ===================== TRADITIONAL & HISTORICAL =====================
  {
    id: 'nhat_binh',
    category: 'traditional',
    nameEn: 'Nhật Bình',
    nameVi: 'Áo Nhật Bình',
    origin: 'Vietnam · Nguyễn Dynasty',
    foldNoteEn:
      'Wide rectangular collar frames the chest flatly while broad banded sleeves (ngũ sắc) cascade in heavy architectural folds. Raising a shoulder shifts the collar edge sharply.',
    foldNoteVi:
      'Cổ vuông Nhật Bình ôm phẳng ngang ngực, tay áo rộng viền ngũ sắc đổ nếp bản lớn uy nghi. Khi nâng hoặc nghiêng vai, bản cổ tạo nếp căng chéo rất rõ.',
    studioPalette: {
      primary: '#eeeae2',
      secondary: '#e1dbd0',
      accent: '#cfc6b8',
      trim: '#bfb4a2',
    },
    authenticPalette: {
      primary: '#b8322a', // Royal vermilion/crimson silk brocade
      secondary: '#f2eadc', // Inner white silk skirt/trousers
      accent: '#d4a64a', // Imperial gold collar trim
      trim: '#2c6b66', // Five-color cuff & brocade band
    },
    controls: {
      sleeveFullness: true,
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Embroidered collar & sleeve bands',
      accessoryLabelVi: 'Viền cổ & dải ngũ sắc tay áo',
    },
    defaults: {
      stiffness: 0.4,
      creases: 0.5,
      sleeveFullness: 1.1,
      skirtLength: 85,
      showAccessory: true,
    },
  },
  {
    id: 'ao_dai',
    category: 'traditional',
    nameEn: 'Áo Dài',
    nameVi: 'Áo Dài',
    origin: 'Vietnam',
    foldNoteEn:
      'Fitted raglan bodice hugs the bust & waist with diagonal tension folds from shoulder movement, while the split front & back silk panels (tà) flutter independently over wide trousers.',
    foldNoteVi:
      'Thân áo tay raglan ôm gọn vòng eo, tạo nếp kéo chéo từ vai xuống ngực; hai tà trước sau xẻ cao bay nhẹ độc lập trong gió trên nền quần lụa ống rộng.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#e8e4dc', // Classic pearl ivory silk
      secondary: '#d9d4cb', // Flowing silk trousers
      accent: '#c2414b', // Subtle lotus accent trim
      trim: '#d4a574',
    },
    controls: {
      fit: true,
      collarStyle: true,
      skirtLength: true,
      sleeveFullness: true,
      accessory: true,
      accessoryLabelEn: 'Wide flowing silk trousers',
      accessoryLabelVi: 'Quần lụa ống rộng',
    },
    defaults: {
      fit: 'slim',
      collarStyle: 'traditional',
      stiffness: -0.9,
      creases: 0.35,
      sleeveFullness: 0.85,
      skirtLength: 88,
      showAccessory: true,
    },
  },
  {
    id: 'yukata',
    category: 'traditional',
    nameEn: 'Yukata',
    nameVi: 'Yukata',
    origin: 'Japan · Summer Cotton',
    foldNoteEn:
      'Crisp cotton creates angular elbow creases and clean vertical pleats tucked under the flat hanhaba obi. Overlapping Y-collar responds sensitively to shoulder protraction.',
    foldNoteVi:
      'Chất liệu cotton đứng phom tạo nếp gập sắc nét quanh khuỷu tay và dồn gọn vào đai obi. Cổ chữ Y đắp chéo biến đổi rõ khi đưa vai ra trước hoặc sau.',
    studioPalette: {
      primary: '#eceae4',
      secondary: '#dfd9ce',
      accent: '#b8afa1',
      trim: '#a99e8e',
    },
    authenticPalette: {
      primary: '#2d4566', // Indigo cotton
      secondary: '#f5f1e8', // Collar under-edge
      accent: '#c4493b', // Vermilion hanhaba obi
      trim: '#e6c57f', // Obi cord
    },
    controls: {
      cut: true,
      sleeveFullness: true,
      accessory: true,
      accessoryLabelEn: 'Hanhaba obi & back bow',
      accessoryLabelVi: 'Đai Obi & nơ sau lưng',
    },
    defaults: {
      stiffness: 0.35,
      creases: 0.65,
      sleeveFullness: 0.95,
      skirtLength: 82,
      showAccessory: true,
    },
  },
  {
    id: 'kimono',
    category: 'traditional',
    nameEn: 'Kimono (Furisode)',
    nameVi: 'Kimono (Furisode)',
    origin: 'Japan · Formal Silk',
    foldNoteEn:
      'Deep hanging furisode sleeves swing like weighted pendulums under gravity and wind, while the structured fukuro obi anchors crisp radiating waist tension lines.',
    foldNoteVi:
      'Tay áo furisode dài rủ nặng theo trọng lực và gió; đai fukuro obi bản lớn giữ chặt eo tạo các nếp tỏa hướng từ thắt lưng và cổ áo.',
    studioPalette: {
      primary: '#eeeae2',
      secondary: '#e0d9ce',
      accent: '#c8bfb0',
      trim: '#b6ab9a',
    },
    authenticPalette: {
      primary: '#9e2b39', // Deep crimson chirimen silk
      secondary: '#f4efe6', // Layered juban collar
      accent: '#d6ae55', // Brocade gold fukuro obi
      trim: '#3a6b5e', // Obiage / obijime detail
    },
    controls: {
      sleeveFullness: true,
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Fukuro obi & taiko knot',
      accessoryLabelVi: 'Đai Fukuro Obi & nơ lưng',
    },
    defaults: {
      stiffness: -0.1,
      creases: 0.45,
      sleeveFullness: 1.35,
      skirtLength: 92,
      showAccessory: true,
    },
  },
  {
    id: 'hanbok',
    category: 'traditional',
    nameEn: 'Hanbok',
    nameVi: 'Hanbok',
    origin: 'Korea · Jeogori & Chima',
    foldNoteEn:
      'Cropped jeogori jacket with curved baerae sleeves and fluttering goreum ties sits above a high-waisted, dome-shaped pleated chima skirt supported by inner volume.',
    foldNoteVi:
      'Áo ngắn jeogori tay cong kèm dây thắt goreum mềm mại nằm trên chân váy chima xếp ly cạp cao bồng bềnh dạng vòm.',
    studioPalette: {
      primary: '#efeae2',
      secondary: '#e5dfd6',
      accent: '#d5cbbd',
      trim: '#f7f5f0',
    },
    authenticPalette: {
      primary: '#e8c4c0', // Soft coral-pink chima
      secondary: '#f5efe6', // Ivory jeogori bodice
      accent: '#6f9c8d', // Jade goreum ribbon & cuffs
      trim: '#ffffff', // Crisp white dongjeong collar
    },
    controls: {
      skirtVolume: true,
      skirtLength: true,
      sleeveFullness: true,
      accessory: true,
      accessoryLabelEn: 'Goreum chest ribbons',
      accessoryLabelVi: 'Dải dây thắt Goreum',
    },
    defaults: {
      stiffness: 0.25,
      creases: 0.55,
      skirtVolume: 1.2,
      skirtLength: 90,
      sleeveFullness: 1.0,
      showAccessory: true,
    },
  },
  {
    id: 'hanfu',
    category: 'traditional',
    nameEn: 'Hanfu (Ruqun)',
    nameVi: 'Hán phục (Nhu quần)',
    origin: 'China · Cross-Collar Ruqun',
    foldNoteEn:
      'Sweeping guangxiu wide sleeves hang in dramatic U-curves below the forearm, paired with an ethereal flowing pibo silk shawl and high-waisted pleated maxi skirt.',
    foldNoteVi:
      'Tay áo quảng tụ (guangxiu) rủ rộng tạo đường cong chữ U mềm mại dưới cẳng tay, kết hợp dải lụa phi bạch (pibo) bay bổng và váy xếp ly cạp cao.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#7fa19c', // Celadon silk skirt
      secondary: '#f4efe7', // Ivory cross-collar blouse
      accent: '#cf6f68', // Peach-crimson waist sash & trim
      trim: '#e9d6c5', // Ethereal pibo silk ribbon
    },
    controls: {
      sleeveFullness: true,
      skirtLength: true,
      skirtVolume: true,
      accessory: true,
      accessoryLabelEn: 'Pibo floating silk shawl',
      accessoryLabelVi: 'Dải lụa khoác vai Phi Bạch',
    },
    defaults: {
      stiffness: -1.1,
      creases: 0.35,
      sleeveFullness: 1.35,
      skirtLength: 92,
      skirtVolume: 1.05,
      showAccessory: true,
    },
  },
  {
    id: 'victorian',
    category: 'traditional',
    nameEn: 'Victorian Dress',
    nameVi: 'Váy Victoria',
    origin: 'Europe · 19th Century',
    foldNoteEn:
      'Structured corseted bodice with voluminous leg-of-mutton puff sleeves transitions sharply into a full crinoline bell skirt and layered peplum overskirt.',
    foldNoteVi:
      'Thân áo corset ôm gọn eo kết hợp tay phồng cổ điển (leg-of-mutton) chuyển mạnh sang chân váy phồng khung crinoline nhiều tầng.',
    studioPalette: {
      primary: '#ede9e1',
      secondary: '#e0d9ce',
      accent: '#cbc2b3',
      trim: '#f7f5f0',
    },
    authenticPalette: {
      primary: '#5a2432', // Deep Victorian burgundy satin
      secondary: '#3f1924', // Corset bodice & peplum
      accent: '#d9c6a8', // Antique lace collar & cuffs
      trim: '#8c6943', // Satin waist trim
    },
    controls: {
      collarStyle: true,
      sleeveFullness: true,
      skirtVolume: true,
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Tiered bustle overskirt',
      accessoryLabelVi: 'Tầng váy phủ hông (Overskirt)',
    },
    defaults: {
      collarStyle: 'traditional',
      stiffness: 0.45,
      creases: 0.5,
      sleeveFullness: 1.25,
      skirtVolume: 1.35,
      skirtLength: 94,
      showAccessory: true,
    },
  },
  {
    id: 'grecian',
    category: 'traditional',
    nameEn: 'Grecian Chiton',
    nameVi: 'Áo choàng Hy Lạp',
    origin: 'Ancient Greece',
    foldNoteEn:
      'Pinned directly at the shoulders with cascading kolpos waterfall drapery. Adjusting one shoulder higher than the other immediately shifts diagonal tension folds across the torso.',
    foldNoteVi:
      'Ghim trực tiếp tại hai vai với nếp vải rủ tầng mềm mại. Nâng lệch một bên vai sẽ lập tức tạo chuỗi nếp kéo chéo kinh điển qua ngực.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#f1ece1', // Unbleached draped linen
      secondary: '#e5decb',
      accent: '#c59b47', // Gold fibula clasp & waist cord
      trim: '#b88f3d',
    },
    controls: {
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Overfold (Apoptygma) & gold cord',
      accessoryLabelVi: 'Tầng vải rủ ngực & dây thắt vàng',
    },
    defaults: {
      stiffness: -1.0,
      creases: 0.4,
      skirtLength: 88,
      showAccessory: true,
    },
  },
  {
    id: 'cloak',
    category: 'traditional',
    nameEn: 'Shoulder Cloak',
    nameVi: 'Áo choàng vai',
    origin: 'Historical / Fantasy Mantle',
    foldNoteEn:
      'Anchored across both clavicles over a fitted tunic. Broadening, shrugging, or rolling the shoulders forward dramatically transforms the cape sweep and shoulder pleat fan.',
    foldNoteVi:
      'Khoác trực tiếp qua hai xương đòn bên ngoài áo tunic. Mở rộng, nhún vai hoặc đưa vai ra trước làm thay đổi tức thì độ xòe và nếp quạt của áo choàng.',
    studioPalette: {
      primary: '#e7e2d9',
      secondary: '#d8d2c7',
      accent: '#b7aea0',
      trim: '#8d7d69',
    },
    authenticPalette: {
      primary: '#2d3b38', // Forest wool mantle
      secondary: '#d9d1c3', // Linen inner tunic
      accent: '#8c6239', // Leather belt & clasp
      trim: '#b89451', // Brass shoulder brooch
    },
    controls: {
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Inner belted tunic',
      accessoryLabelVi: 'Áo tunic thắt lưng bên trong',
    },
    defaults: {
      stiffness: 0.1,
      creases: 0.4,
      skirtLength: 86,
      showAccessory: true,
    },
  },

  // ===================== CLOTHING: TOPS (TRADITIONAL & MODERN) =====================
  {
    id: 'nhat_binh_top',
    category: 'tops',
    nameEn: 'Nhật Bình Robe',
    nameVi: 'Áo Nhật Bình',
    origin: 'Vietnam · Traditional Top',
    foldNoteEn:
      'Open-front royal brocade coat with rectangular gold collar and wide banded ngũ sắc sleeves—ideal for studying upper-body tension folds.',
    foldNoteVi:
      'Áo choàng cổ vuông Nhật Bình kèm tay rộng viền ngũ sắc giúp nghiên cứu rõ nếp căng phần vai và tay áo.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#b8322a',
      secondary: '#f2eadc',
      accent: '#d4a64a',
      trim: '#245d59',
    },
    controls: {
      sleeveFullness: true,
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Embroidered collar & ngũ sắc cuffs',
      accessoryLabelVi: 'Viền cổ & dải ngũ sắc',
    },
    defaults: { stiffness: 0.35, creases: 0.48, sleeveFullness: 1.1, skirtLength: 64, showAccessory: true },
  },
  {
    id: 'ao_dai_top',
    category: 'tops',
    nameEn: 'Áo Dài Tunic',
    nameVi: 'Áo Dài (Áo)',
    origin: 'Vietnam · Traditional Top',
    foldNoteEn:
      'Fitted raglan silk tunic with Mandarin collar and fluttering split front/back tà panels.',
    foldNoteVi:
      'Thân áo dài tay raglan ôm eo kèm cổ cao và hai tà xẻ mềm mại.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#ebe6dc', secondary: '#dcd6ca', accent: '#c2414b', trim: '#d4a574' },
    controls: { fit: true, collarStyle: true, skirtLength: true, sleeveFullness: true },
    defaults: { fit: 'regular', collarStyle: 'traditional', stiffness: -0.8, creases: 0.35, sleeveFullness: 0.95, skirtLength: 82 },
  },
  {
    id: 'hanbok_jeogori',
    category: 'tops',
    nameEn: 'Hanbok Jeogori',
    nameVi: 'Áo Jeogori (Hanbok)',
    origin: 'Korea · Traditional Top',
    foldNoteEn:
      'Cropped silk jacket with crisp white dongjeong collar, curved baerae sleeves, and fluttering goreum ties.',
    foldNoteVi:
      'Áo ngắn jeogori cổ trắng dongjeong, tay cong baerae và dải dây goreum bay tự do.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#f5efe6', secondary: '#e8c4c0', accent: '#6f9c8d', trim: '#ffffff' },
    controls: { sleeveFullness: true, accessory: true, accessoryLabelEn: 'Goreum chest ribbons', accessoryLabelVi: 'Dải dây Goreum' },
    defaults: { stiffness: 0.2, creases: 0.5, sleeveFullness: 1.0, showAccessory: true },
  },
  {
    id: 'hanfu_top',
    category: 'tops',
    nameEn: 'Hanfu Shangyi',
    nameVi: 'Áo Hán phục',
    origin: 'China · Traditional Top',
    foldNoteEn:
      'Cross-collar jiaoling blouse with dramatic hanging guangxiu wide sleeves and optional floating pibo shawl.',
    foldNoteVi:
      'Áo giao lĩnh tay quảng tụ rộng rủ sâu kèm dải lụa phi bạch khoác vai.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#f4efe7', secondary: '#7fa19c', accent: '#cf6f68', trim: '#e9d6c5' },
    controls: { sleeveFullness: true, accessory: true, accessoryLabelEn: 'Pibo silk shawl', accessoryLabelVi: 'Dải lụa Phi Bạch' },
    defaults: { stiffness: -1.0, creases: 0.35, sleeveFullness: 1.32, showAccessory: true },
  },
  {
    id: 'haori',
    category: 'tops',
    nameEn: 'Japanese Haori',
    nameVi: 'Áo khoác Haori',
    origin: 'Japan · Traditional Top',
    foldNoteEn:
      'Open-front hip-length kimono jacket with clean vertical lapels, hanging tamoto sleeves, and chest haori-himo tie.',
    foldNoteVi:
      'Áo khoác Haori mở vạt trước dài ngang hông, tay hộp tamoto và dây cài ngực truyền thống.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#2b3d54', secondary: '#ede8de', accent: '#c84b3e', trim: '#d4a64a' },
    controls: { cut: true, sleeveFullness: true, skirtLength: true },
    defaults: { stiffness: 0.35, creases: 0.55, sleeveFullness: 1.0, skirtLength: 52 },
  },
  {
    id: 'victorian_bodice',
    category: 'tops',
    nameEn: 'Victorian Bodice',
    nameVi: 'Áo Corset Victoria',
    origin: 'Europe · Historical Top',
    foldNoteEn:
      'Sculpted corseted satin bodice with dramatic puffed leg-of-mutton sleeves.',
    foldNoteVi:
      'Thân áo corset ôm gọn với tay áo phồng cổ điển đặc trưng thế kỷ 19.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#4e1f2d', secondary: '#3f1924', accent: '#d9c6a8', trim: '#8c6943' },
    controls: { collarStyle: true, sleeveFullness: true },
    defaults: { collarStyle: 'traditional', stiffness: 0.45, creases: 0.45, sleeveFullness: 1.25 },
  },
  {
    id: 'shirt',
    category: 'tops',
    nameEn: 'Shirt',
    nameVi: 'Áo sơ mi',
    origin: 'Modern Classic',
    foldNoteEn:
      'Crisp collared button-up with adjustable fit, sleeve length, and collar-to-hem unbuttoning. Watch diagonal pull creases radiate from armpit to shoulder when lifting an arm.',
    foldNoteVi:
      'Áo sơ mi cổ bẻ tùy chỉnh độ ôm, độ dài tay và từng cúc áo. Quan sát nếp kéo chéo tỏa từ nách lên vai khi giơ tay hoặc nhún vai.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#eff2f6',
      secondary: '#e2e6ec',
      accent: '#cbd2dc',
      trim: '#94a3b8',
    },
    controls: {
      cut: true,
      fit: true,
      sleeveLength: true,
      unbutton: true,
    },
    defaults: {
      cut: 'womens',
      fit: 'regular',
      sleeveLength: 'long',
      stiffness: 0.1,
      creases: 0.55,
      unbuttoned: [false, false, false, false, false, false, false],
    },
  },
  {
    id: 'coat',
    category: 'tops',
    nameEn: 'Trench Coat',
    nameVi: 'Áo khoác Trench',
    origin: 'Modern Outerwear',
    foldNoteEn:
      'Structured belted lapel coat in heavy gabardine with broad shoulder yokes, deep hem flare, and crisp compressed waist folds above the belt.',
    foldNoteVi:
      'Áo khoác cổ ve thắt đai bằng vải dày, vai đứng phom với các nếp nén sâu quanh thắt lưng và vạt xòe rộng.',
    studioPalette: {
      primary: '#ebe5db',
      secondary: '#ddd6c9',
      accent: '#8c6239',
      trim: '#6e4b2a',
    },
    authenticPalette: {
      primary: '#c9b393',
      secondary: '#b89f7c',
      accent: '#6b4528',
      trim: '#4a2f1b',
    },
    controls: {
      cut: true,
      skirtLength: true,
      accessory: true,
      accessoryLabelEn: 'Waist belt & collar lapels',
      accessoryLabelVi: 'Đai thắt eo & ve áo',
    },
    defaults: {
      cut: 'womens',
      stiffness: 0.7,
      creases: 0.3,
      skirtLength: 74,
      showAccessory: true,
    },
  },
  {
    id: 'down_jacket',
    category: 'tops',
    nameEn: 'Down Jacket',
    nameVi: 'Áo phao',
    origin: 'Modern Winterwear',
    foldNoteEn:
      'Quilted puffer baffles create rounded, pillowy compression folds at the inner elbow and shoulder crease rather than sharp cloth wrinkles.',
    foldNoteVi:
      'Các khoang phao trần bông tạo nếp ép tròn mềm ở mặt trong khuỷu tay và hốc vai thay vì nếp gấp sắc nhọn.',
    studioPalette: {
      primary: '#eceae4',
      secondary: '#dedad1',
      accent: '#c7c1b6',
      trim: '#a9a296',
    },
    authenticPalette: {
      primary: '#465463',
      secondary: '#374350',
      accent: '#28313b',
      trim: '#1f262e',
    },
    controls: {
      cut: true,
      sleeveFullness: true,
    },
    defaults: {
      cut: 'womens',
      stiffness: 1.0,
      creases: 0.2,
      sleeveFullness: 1.15,
    },
  },

  // ===================== CLOTHING: BOTTOMS (TRADITIONAL & MODERN) =====================
  {
    id: 'hanfu_mamianqun',
    category: 'bottoms',
    nameEn: 'Mamianqun',
    nameVi: 'Váy Mã Diện Quần',
    origin: 'China · Ming Horse-Face Skirt',
    foldNoteEn:
      'Flat smooth front & back center apron panels flanked by dense accordion side pleats and a gold-woven hem border (zhuanghua).',
    foldNoteVi:
      'Mặt trước và sau phẳng rộng (mã diện), hai bên xếp ly nhỏ sắc nét với viền gấm dệt vàng ở chân váy.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#8e2b33', secondary: '#f2eadc', accent: '#d1a44f', trim: '#284a54' },
    controls: { skirtLength: true, skirtVolume: true },
    defaults: { stiffness: 0.45, creases: 0.72, skirtLength: 88, skirtVolume: 1.12 },
  },
  {
    id: 'hakama',
    category: 'bottoms',
    nameEn: 'Japanese Hakama',
    nameVi: 'Quần váy Hakama',
    origin: 'Japan · Traditional Bottoms',
    foldNoteEn:
      'Structured wide-leg pleated hakama with 5 crisp front pleats, firm waist koshi-ita sash, and Sendaihira pinstripe weave.',
    foldNoteVi:
      'Quần váy Hakama ống siêu rộng với các nếp ly sâu đứng phom và đai lưng thắt gọn.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#28344a', secondary: '#e8e4dc', accent: '#1d2638', trim: '#a69d8e' },
    controls: { skirtLength: true, skirtVolume: true },
    defaults: { stiffness: 0.55, creases: 0.7, skirtLength: 88, skirtVolume: 1.15 },
  },
  {
    id: 'hanbok_chima',
    category: 'bottoms',
    nameEn: 'Hanbok Chima',
    nameVi: 'Váy Chima (Hanbok)',
    origin: 'Korea · Traditional Skirt',
    foldNoteEn:
      'High-waisted dome-shaped gathered silk chima skirt supported by an inner sokchima petticoat.',
    foldNoteVi:
      'Chân váy chima cạp cao xếp ly dày với phom vòm bồng bềnh đặc trưng.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#e4beb9', secondary: '#f5efe6', accent: '#c99b95', trim: '#ffffff' },
    controls: { skirtLength: true, skirtVolume: true },
    defaults: { stiffness: 0.25, creases: 0.55, skirtLength: 90, skirtVolume: 1.2 },
  },
  {
    id: 'ao_dai_trousers',
    category: 'bottoms',
    nameEn: 'Áo Dài Trousers',
    nameVi: 'Quần Lụa Áo Dài',
    origin: 'Vietnam · Silk Trousers',
    foldNoteEn:
      'Ultra-fluid wide-leg silk trousers that ripple effortlessly with leg stride and wind.',
    foldNoteVi:
      'Quần lụa ống rộng mềm rủ tạo các ống nếp uyển chuyển theo bước chân và gió.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#ebe7df', secondary: '#ded9cf', accent: '#cfc9be', trim: '#c0b9ac' },
    controls: { fit: true },
    defaults: { fit: 'loose', stiffness: -1.0, creases: 0.3 },
  },
  {
    id: 'victorian_skirt',
    category: 'bottoms',
    nameEn: 'Victorian Skirt',
    nameVi: 'Váy Phồng Victoria',
    origin: 'Europe · Crinoline Gown Skirt',
    foldNoteEn:
      'Full 19th-century damask crinoline bell skirt topped with a swagged bustle overskirt.',
    foldNoteVi:
      'Chân váy phồng khung crinoline họa tiết gấm damask kèm tầng váy phủ hông.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: { primary: '#5a2432', secondary: '#3f1924', accent: '#d9c6a8', trim: '#8c6943' },
    controls: { skirtLength: true, skirtVolume: true, accessory: true, accessoryLabelEn: 'Tiered bustle overskirt', accessoryLabelVi: 'Tầng váy phủ hông' },
    defaults: { stiffness: 0.45, creases: 0.5, skirtLength: 92, skirtVolume: 1.3, showAccessory: true },
  },
  {
    id: 'pleated_skirt',
    category: 'bottoms',
    nameEn: 'Pleated Skirt',
    nameVi: 'Chân váy xếp ly',
    origin: 'Modern Bottoms',
    foldNoteEn:
      'Knife-pleated silhouette flares cleanly from the waist and fans dramatically under crosswind or hip movement.',
    foldNoteVi:
      'Váy xếp ly sắc nét xòe đều từ eo, bung tán rõ ràng dưới tác động của gió ngang hoặc chuyển động hông.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#323c52',
      secondary: '#e8e4dc',
      accent: '#232a3a',
      trim: '#1b202d',
    },
    controls: {
      skirtLength: true,
      skirtVolume: true,
    },
    defaults: {
      stiffness: 0.4,
      creases: 0.75,
      skirtLength: 48,
      skirtVolume: 1.05,
    },
  },
  {
    id: 'long_skirt',
    category: 'bottoms',
    nameEn: 'Long Skirt',
    nameVi: 'Váy dài',
    origin: 'Modern Bottoms',
    foldNoteEn:
      'Fluid A-line ankle skirt produces long, gentle pipe folds that curve around the knees and billow smoothly in wind.',
    foldNoteVi:
      'Váy dài chữ A rủ mềm tạo các ống nếp dài uốn quanh đầu gối và bay mượt theo hướng gió.',
    studioPalette: STUDIO_CREAM,
    authenticPalette: {
      primary: '#8f6f5b',
      secondary: '#e6dfd5',
      accent: '#6f5343',
      trim: '#543d30',
    },
    controls: {
      skirtLength: true,
      skirtVolume: true,
    },
    defaults: {
      stiffness: -0.6,
      creases: 0.25,
      skirtLength: 86,
      skirtVolume: 1.0,
    },
  },
  {
    id: 'trousers',
    category: 'bottoms',
    nameEn: 'Wide Trousers',
    nameVi: 'Quần ống rộng',
    origin: 'Modern Bottoms',
    foldNoteEn:
      'High-waisted wide-leg trousers show classic knee-break folds, hip drape, and fabric pooling near the ankle.',
    foldNoteVi:
      'Quần ống rộng cạp cao thể hiện rõ nếp gãy ở gối, độ rủ hông và nếp đổ ở gấu quần.',
    studioPalette: {
      primary: '#ece8e0',
      secondary: '#ded8ce',
      accent: '#8c6239',
      trim: '#6e4b2a',
    },
    authenticPalette: {
      primary: '#57534e',
      secondary: '#e5e0d8',
      accent: '#7c5334',
      trim: '#5c3c24',
    },
    controls: {
      fit: true,
      accessory: true,
      accessoryLabelEn: 'Leather waist belt',
      accessoryLabelVi: 'Thắt lưng da',
    },
    defaults: {
      fit: 'loose',
      stiffness: 0.2,
      creases: 0.45,
      showAccessory: true,
    },
  },
];

export function getGarmentById(id: GarmentId): GarmentMetadata {
  return GARMENTS.find((g) => g.id === id) ?? GARMENTS[0];
}
