import { Archive } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DialogTitle } from '@/components/ui/dialog';

interface ArchiveHeaderProps {
    totalArchives?: number;
}

export function ArchiveHeader({ totalArchives }: ArchiveHeaderProps) {
    const { t } = useTranslation();

    return (
        <header className="flex min-h-16 shrink-0 items-center gap-2 border-b border-border-glass bg-glass-bg px-4 py-2 pe-14 backdrop-blur-md">
            <Archive aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" />
            <div>
                <DialogTitle>{t('archive.page.title')}</DialogTitle>
                {totalArchives !== undefined && (
                    <p className="text-xs text-text-muted">{t('archive.search.totalArchives', { count: totalArchives })}</p>
                )}
            </div>
        </header>
    );
}
