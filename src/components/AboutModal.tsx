import React from 'react';
import { X } from 'lucide-react';
import { Language } from '../types/simulator';

interface AboutModalProps {
  lang: Language;
  open: boolean;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ lang, open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white border border-neutral-200 shadow-2xl p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-semibold text-neutral-950">GarmentSimulator</h2>
            <p className="text-[12px] text-neutral-500">
              {lang === 'vi'
                ? 'Phòng tham chiếu trang phục cổ truyền, nếp vải & tư thế bàn tay 3D cho họa sĩ'
                : '3D Traditional Clothing, Cloth Folds & Hand Pose Reference Studio for Artists'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-neutral-200 flex items-center justify-center text-neutral-500 hover:text-neutral-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-[13px] leading-relaxed text-neutral-700">
          <p>
            {lang === 'vi'
              ? 'Lấy cảm hứng từ HandRef, GarmentSimulator mở rộng thư viện trang phục 3D mô phỏng vật lý thời gian thực (XPBD) với đa dạng cổ phục và trang phục lịch sử: Áo Nhật Bình, Áo Dài, Yukata, Kimono (Furisode), Hanbok, Hán phục (Nhu quần & Phi bạch), Váy Victoria, Áo choàng Hy Lạp, Áo choàng vai và đầy đủ trang phục hiện đại.'
              : 'Inspired by HandRef, GarmentSimulator expands real-time 3D cloth simulation (XPBD) with traditional and historical garments: Nhật Bình, Áo Dài, Yukata, Kimono (Furisode), Hanbok, Hanfu (Ruqun & Pibo), Victorian Dress, Grecian Chiton, Shoulder Cloak, alongside modern wardrobe staples and an articulated 3D Hand reference.'}
          </p>
          <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-3.5 space-y-1.5">
            <div className="text-[12px] font-semibold text-neutral-900">
              {lang === 'vi' ? 'Điểm nổi bật cho họa sĩ:' : 'Key Artist Features:'}
            </div>
            <ul className="list-disc pl-4 space-y-1 text-[12px] text-neutral-600">
              <li>
                <strong>{lang === 'vi' ? 'Điều chỉnh vị trí vai (Xương đòn):' : 'Clavicle & Shoulder Position:'}</strong>{' '}
                {lang === 'vi'
                  ? 'Nâng/hạ vai (nhún vai), đưa vai ra trước/sau và mở rộng độ ngang vai độc lập từng bên — quan sát ngay nếp căng chéo qua cổ áo và tay áo.'
                  : 'Independently adjust shoulder elevation (shrug), protraction (roll forward/back), and width to study diagonal tension folds across collars and sleeves.'}
              </li>
              <li>
                <strong>{lang === 'vi' ? 'Kéo vải trực tiếp & Gió:' : 'Interactive Pull Fabric & Wind:'}</strong>{' '}
                {lang === 'vi'
                  ? 'Bật chế độ kéo vải ở góc trên bên phải để túm kéo trực tiếp trên nếp áo, đóng băng khung hình hoặc lưu/tải trạng thái nếp vải (.json).'
                  : 'Toggle Pull Fabric in the top-right canvas bar to tug cloth directly, add directional wind, freeze folds, or save/load fold snapshots (.json).'}
              </li>
              <li>
                <strong>Notan & Line Art:</strong>{' '}
                {lang === 'vi'
                  ? 'Chuyển tức thì giữa chế độ sáng thực, mảng sáng-tối 2 sắc độ (Notan) và nét mực (Line art) kèm hộp điều khiển hướng đèn 3D.'
                  : 'Switch instantly between studio lighting, two-value Notan shadow separation, and real-time normal+depth Sobel Line Art with an interactive 3D Light-Box.'}
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
