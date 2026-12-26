import { useState, type FormEvent } from 'react';
import { ArrowRight, Clock3, Search, Sparkles, Zap } from 'lucide-react';
import { QUICK_LINKS, formatTime, hostname } from '../lib/browser';
import type { HistoryEntry } from '../types';

interface StartPageProps {
  onNavigate: (value: string) => void;
  onOpenBookmarks: () => void;
  recent: HistoryEntry[];
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`} aria-label="Neogara">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40" fill="none">
          <defs>
            <linearGradient id="neogara-mark-gradient" x1="5" y1="4" x2="35" y2="37" gradientUnits="userSpaceOnUse">
              <stop stopColor="#B7A8FF" />
              <stop offset="0.52" stopColor="#8B7CFF" />
              <stop offset="1" stopColor="#5ED6C0" />
            </linearGradient>
          </defs>
          <rect width="40" height="40" rx="13" fill="url(#neogara-mark-gradient)" />
          <path d="M11 28V12L29 28V12" stroke="white" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M27.5 8.5L29 11L31.5 12.5L29 14L27.5 16.5L26 14L23.5 12.5L26 11L27.5 8.5Z" fill="white" fillOpacity=".9" />
        </svg>
      </span>
      {!compact && <span className="brand-word">neogara<span className="brand-dot">.</span></span>}
    </div>
  );
}

export default function StartPage({ onNavigate, onOpenBookmarks, recent }: StartPageProps) {
  const [query, setQuery] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    if (query.trim()) onNavigate(query);
  }

  return (
    <main className="start-page">
      <div className="aurora aurora-one" />
      <div className="aurora aurora-two" />
      <div className="start-grid" />
      <div className="start-content">
        <section className="hero">
          <Logo />
          <div className="hero-kicker"><Sparkles size={13} /> Твоё пространство для интернета</div>
          <h1>Интернет, который<br /><span>летает.</span></h1>
          <p className="hero-description">Быстрый браузер без лишнего.<br />Твои сайты, закладки и история — всегда под рукой.</p>

          <form className="hero-search" onSubmit={submit}>
            <Search size={20} className="hero-search-icon" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Поиск или введите адрес"
              aria-label="Поиск или адрес"
            />
            <span className="search-shortcut">Ctrl K</span>
            <button type="submit" className="hero-search-submit" aria-label="Найти" disabled={!query.trim()}>
              <ArrowRight size={19} />
            </button>
          </form>
          <div className="hero-hint"><Zap size={13} /> Просто начни вводить — Neogara найдёт нужное</div>
        </section>

        <section className="quick-section">
          <div className="section-heading">
            <div>
              <span className="section-eyebrow">ОБЫЧНО НАЧИНАЮТ ЗДЕСЬ</span>
              <h2>Быстрый доступ</h2>
            </div>
            <button className="text-button" onClick={onOpenBookmarks}>Мои закладки <ArrowRight size={14} /></button>
          </div>
          <div className="quick-grid">
            {QUICK_LINKS.map((link) => (
              <button className="quick-link" key={link.name} onClick={() => onNavigate(link.url)}>
                <span className="quick-link-icon" style={{ '--link-color': link.color } as React.CSSProperties}>
                  {link.mark}
                </span>
                <span>{link.name}</span>
                <ArrowRight className="quick-link-arrow" size={14} />
              </button>
            ))}
          </div>
        </section>

        <section className="recent-section">
          <div className="section-heading recent-heading">
            <div>
              <span className="section-eyebrow">ВЕРНУТЬСЯ СЮДА</span>
              <h2>Недавние страницы</h2>
            </div>
            {recent.length > 0 && <span className="muted-label">{recent.length} {recent.length === 1 ? 'страница' : 'страницы'}</span>}
          </div>
          {recent.length > 0 ? (
            <div className="recent-grid">
              {recent.slice(0, 3).map((entry) => (
                <button className="recent-card" key={entry.id} onClick={() => onNavigate(entry.url)}>
                  <span className="recent-card-top">
                    <span className="recent-globe">{hostname(entry.url).slice(0, 1).toUpperCase()}</span>
                    <Clock3 size={14} />
                  </span>
                  <strong>{entry.title || hostname(entry.url)}</strong>
                  <span className="recent-url">{hostname(entry.url)}</span>
                  <span className="recent-time">{formatTime(entry.visitedAt)}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-recent">
              <span className="empty-recent-icon"><Clock3 size={19} /></span>
              <div><strong>Здесь появится твоё продолжение</strong><span>Открой любую страницу — мы сохраним её в истории.</span></div>
            </div>
          )}
        </section>
      </div>
      <footer className="start-footer">
        <span><span className="status-dot" /> Neogara готова к работе</span>
        <span className="footer-shortcuts"><kbd>Ctrl</kbd><span>+</span><kbd>L</kbd> адрес <span className="footer-separator">·</span><kbd>Ctrl</kbd><span>+</span><kbd>T</kbd> новая вкладка</span>
      </footer>
    </main>
  );
}
