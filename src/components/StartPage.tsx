import { useRef, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { LogoMark } from './Logo';

interface StartPageProps {
  onNavigate: (value: string) => void;
}

export default function StartPage({ onNavigate }: StartPageProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = inputRef.current?.value.trim() || '';
    if (value) onNavigate(value);
  }

  return (
    <main className="start-page minimal-start">
      <form className="start-input" role="search" onSubmit={submit}>
        <Search className="start-input-icon" size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          className="start-input-field"
          type="text"
          name="q"
          aria-label="Поиск или адрес"
          placeholder="Поиск или введите адрес"
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="search"
          spellCheck={false}
        />
      </form>
      <LogoMark className="start-page-eye" />
    </main>
  );
}
