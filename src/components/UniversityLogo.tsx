import { useEffect, useState } from 'react';
import { getInitials, resolveUniversityLogo } from '../lib/logos';
import type { ExamRecord } from '../types';

interface UniversityLogoProps {
  exam: Partial<ExamRecord>;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'h-9 w-9 text-xs rounded-xl',
  md: 'h-11 w-11 text-sm rounded-xl',
  lg: 'h-14 w-14 text-base rounded-2xl',
};

export function UniversityLogo({ exam, size = 'md' }: UniversityLogoProps) {
  const [failed, setFailed] = useState(false);
  const logoSrc = resolveUniversityLogo(exam);
  const initials = getInitials(exam.universityName || '', exam.universityShortName);

  useEffect(() => {
    setFailed(false);
  }, [logoSrc]);

  if (!logoSrc || failed) {
    return (
      <div
        aria-hidden="true"
        className={`${SIZE_CLASSES[size]} shrink-0 flex items-center justify-center font-bold tracking-tight border border-[var(--border)] bg-[var(--pri-soft)] text-[var(--pri)] select-none`}
      >
        {initials}
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASSES[size]} shrink-0 overflow-hidden border border-[var(--border)] bg-white/95 dark:bg-white/90 p-1 flex items-center justify-center shadow-xs`}
    >
      <img
        src={logoSrc}
        alt={`${exam.universityShortName || exam.universityName || 'University'} crest`}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-contain"
      />
    </div>
  );
}
