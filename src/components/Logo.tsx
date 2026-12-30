/**
 * Neogara brand mark: the eye rendered as bold ASCII glyphs — the
 * same artwork as assets/app-logo.png and assets/mark.svg at UI
 * scale. Glyphs follow currentColor so the almond adapts to the
 * theme; the pupil stays blood-red (#ef263b) in every theme.
 * JetBrains Mono keeps the columns aligned.
 */
const GLYPH_ROWS = [
    "   =+++==",
    "= *#%##+= $$$+=",
    "+ %%%%*$@B88BB@#*+=",
    "==##%%$@8     B@%%%* +",
    "  #%%%$B8     B@##%*=%+",
    "   =#%#@B8  8B@%%%# ##+=",
    "      +#%@@@@$%%%%*+%*=",
    "         =**#%%%%++%*=  =",
    "                        *",
  ];
const RED_ROWS = [
    "",
    "          $$$",
    "       $@B88BB@",
    "      $@8     B@",
    "      $B8     B@",
    "       @B8  8B@",
    "         @@@@$",
    "",
    "",
  ];
const FONT_SIZE = 3.2;
const LINE_HEIGHT = 2.88;
const FIRST_BASELINE = 13.648;

export function LogoMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false" style={{ whiteSpace: 'pre' }}>
      {GLYPH_ROWS.map((row, index) => (
        row.trim()
          ? <text key={index} x={0} y={FIRST_BASELINE + index * LINE_HEIGHT} fill="currentColor" fontFamily="'JetBrains Mono Variable', 'JetBrains Mono', monospace" fontWeight={700} fontSize={FONT_SIZE}>{row}</text>
          : null
      ))}
      {RED_ROWS.map((row, index) => (
        row.trim()
          ? <text key={index} x={0} y={FIRST_BASELINE + index * LINE_HEIGHT} fill="#ef263b" fontFamily="'JetBrains Mono Variable', 'JetBrains Mono', monospace" fontWeight={700} fontSize={FONT_SIZE}>{row}</text>
          : null
      ))}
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
