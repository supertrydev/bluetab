import { keyCaps } from '@/quick-search/shortcuts';

export function KeyCaps({ shortcut }: { shortcut: string }) {
  return <span dir="ltr" className="inline-flex flex-wrap gap-1">
    {keyCaps(shortcut).map(key => <kbd key={key}
      className="inline-flex h-6 min-w-6 items-center justify-center rounded-xs bg-bg-1 border border-border px-1.5 text-xs text-text-muted">
      {key}
    </kbd>)}
  </span>;
}
