import React from 'react';
import { ChevronDown } from 'lucide-react';
import { Language, SubjectMode } from '../types/simulator';
import { t } from '../i18n/translations';

interface TopBarProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  subject: SubjectMode;
  onSubjectChange: (subject: SubjectMode) => void;
  onOpenAbout: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  lang,
  onLangChange,
  subject,
  onSubjectChange,
  onOpenAbout,
}) => {
  return (
    <header className="h-14 shrink-0 bg-white border-b border-neutral-200 px-4 flex items-center justify-between gap-3 z-20">
      <div className="flex items-center gap-3.5">
        <div className="flex items-center gap-2.5 select-none">
          <div className="w-7 h-7 rounded-md bg-neutral-950 text-white flex items-center justify-center shadow-xs">
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4a2 2 0 0 1 2 2c0 1.2-1 1.7-2 2.5L4.5 14a1.5 1.5 0 0 0 .9 2.7h13.2a1.5 1.5 0 0 0 .9-2.7L12 8.5" />
              <path d="M7.5 16.7c1.2 1.8 2.8 2.8 4.5 2.8s3.3-1 4.5-2.8" />
            </svg>
          </div>
          <h1 className="text-[15px] font-semibold tracking-tight text-neutral-950">
            {t(lang, 'appName')}
          </h1>
        </div>

        <button
          type="button"
          onClick={onOpenAbout}
          className="text-[13px] text-neutral-500 hover:text-neutral-900 transition-colors cursor-pointer"
        >
          {t(lang, 'about')}
        </button>
      </div>

      <div className="flex items-center gap-2.5">
        {/* Subject Mode Dropdown (matching HandRef top bar) */}
        <div className="relative">
          <select
            aria-label="Subject"
            value={subject}
            onChange={(e) => onSubjectChange(e.target.value as SubjectMode)}
            className="appearance-none h-8 pl-3 pr-8 rounded-lg border border-neutral-200 bg-white text-[13px] font-medium text-neutral-900 hover:border-neutral-300 focus:outline-none focus:border-neutral-900 transition-colors cursor-pointer"
          >
            <option value="traditional">{t(lang, 'subjectTraditional')}</option>
            <option value="tops">{t(lang, 'subjectTops')}</option>
            <option value="bottoms">{t(lang, 'subjectBottoms')}</option>
            <option value="hands">{t(lang, 'subjectHands')}</option>
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-neutral-500 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
        </div>

        {/* Language Segmented Switch */}
        <div className="inline-flex h-8 rounded-lg border border-neutral-200 bg-neutral-50 p-0.5 text-[12px] font-medium">
          <button
            type="button"
            onClick={() => onLangChange('en')}
            className={`px-2.5 rounded-md transition-colors cursor-pointer ${
              lang === 'en'
                ? 'bg-white text-neutral-950 shadow-2xs'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            English
          </button>
          <button
            type="button"
            onClick={() => onLangChange('vi')}
            className={`px-2.5 rounded-md transition-colors cursor-pointer ${
              lang === 'vi'
                ? 'bg-white text-neutral-950 shadow-2xs'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            Tiếng Việt
          </button>
        </div>
      </div>
    </header>
  );
};
