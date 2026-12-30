/**
 * Neogara brand mark: a filled almond eye, slightly tilted, with a
 * solid blood-red pupil. Geometry (48-unit box, outer span 44, pupil
 * radius 6.5) mirrors assets/mark.svg and scripts/generate-logo.py.
 * The almond follows currentColor so it adapts to the theme; the
 * pupil stays blood-red in every theme (brand constant).
 */
export function LogoMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      <g transform="rotate(-8 24 24)">
        <path d="M4 24C12 9 36 9 44 24C36 39 12 39 4 24Z" fill="currentColor" />
        <circle cx="24" cy="24" r="6.5" fill="#ef263b" />
      </g>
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
