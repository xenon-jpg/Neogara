import { memo } from 'react';
import { BookOpen, ExternalLink, RotateCw, X } from 'lucide-react';
import type { ReaderContent, Tab } from '../types';

interface ReaderViewProps {
  tab: Tab;
  content: ReaderContent | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
  onOpenExternal: (url: string) => void;
}

function ReaderView({ tab, content, loading, error, onClose, onRetry, onOpenExternal }: ReaderViewProps) {
  return (
    <section className="reader-view" aria-label="Режим чтения">
      <header className="reader-toolbar">
        <span className="reader-toolbar-title"><BookOpen size={17} /> Режим чтения</span>
        <div className="reader-toolbar-actions">
          {tab.url && <button type="button" className="secondary-button" onClick={() => onOpenExternal(tab.url!)}><ExternalLink size={14} /> Оригинал</button>}
          <button type="button" className="icon-button" onClick={onClose} title="Вернуться к странице" aria-label="Вернуться к странице"><X size={18} /></button>
        </div>
      </header>
      <div className="reader-scroll">
        {loading ? <div className="reader-state"><BookOpen size={28} /><h2>Собираем статью</h2><p>Убираем лишние элементы со страницы…</p></div> : error ? (
          <div className="reader-state"><BookOpen size={28} /><h2>Не удалось открыть режим чтения</h2><p>{error}</p><button type="button" className="primary-button" onClick={onRetry}><RotateCw size={15} /> Попробовать снова</button></div>
        ) : content ? (
          <article className="reader-article">
            <span className="section-eyebrow">ЧТЕНИЕ БЕЗ ОТВЛЕЧЕНИЙ</span>
            <h1>{content.title || tab.title || 'Статья'}</h1>
            <p className="reader-source">{content.url || tab.url}</p>
            <div className="reader-blocks">
              {content.blocks.length ? content.blocks.map((block, index) => (
                block.type === 'heading'
                  ? <h2 key={`${index}-${block.text.slice(0, 20)}`}>{block.text}</h2>
                  : <p key={`${index}-${block.text.slice(0, 20)}`}>{block.text}</p>
              )) : <p>На этой странице не найдено достаточно текста для режима чтения.</p>}
            </div>
          </article>
        ) : <div className="reader-state"><BookOpen size={28} /><h2>Режим чтения</h2><p>Нажми «Попробовать снова», чтобы извлечь текст со страницы.</p><button type="button" className="primary-button" onClick={onRetry}>Открыть статью</button></div>}
      </div>
    </section>
  );
}

export default memo(ReaderView);
