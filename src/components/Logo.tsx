export default function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`} aria-label="Neogara">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40" fill="none">
          <path d="M4 20s6-10 16-10 16 10 16 10-6 10-16 10S4 20 4 20Z" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="20" cy="20" r="5.2" fill="#ff4d4d" />
          <circle cx="20" cy="20" r="2.1" fill="var(--content)" />
        </svg>
      </span>
      {!compact && <span className="brand-word">Neogara</span>}
    </div>
  );
}
