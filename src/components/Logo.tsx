/**
 * Neogara brand mark: a minimalist eye with a blood-red pupil.
 * The eye outline follows currentColor so it adapts to the theme;
 * the pupil stays blood-red in every theme (brand constant).
 */
export function LogoMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M4 24C11 11 37 11 44 24C37 37 11 37 4 24Z"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="24" r="7.5" fill="#e11d2e" />
      <circle cx="24" cy="24" r="3.2" fill="#57060d" />
      <circle cx="26.9" cy="21.1" r="1.6" fill="#ffffff" opacity="0.92" />
    </svg>
  );
}

export default function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`} aria-label="Neogara">
      <span className="brand-mark" aria-hidden="true">
        <LogoMark />
      </span>
      {!compact && <span className="brand-word">Neogara</span>}
    </div>
  );
}
