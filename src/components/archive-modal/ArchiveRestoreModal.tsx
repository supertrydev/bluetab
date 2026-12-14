import React, { useState, useEffect } from 'react';
import { ArchivedGroup } from '../../types/archive';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ArchivePasswordField, ArchivePasswordNotice } from './ArchivePasswordField';
import { RotateCcw, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isolateBidi } from '@/i18n/bidi';
import { formatDate } from '@/i18n/format';

interface ArchiveRestoreModalProps {
    isOpen: boolean;
    onClose: () => void;
    archive: ArchivedGroup | null;
    onRestore: (password?: string) => Promise<void>;
    returnFocus?: () => void;
}

export function ArchiveRestoreModal({ isOpen, onClose, archive, onRestore, returnFocus }: ArchiveRestoreModalProps) {
    const { t } = useTranslation();
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isRestoring, setIsRestoring] = useState(false);
    useEffect(() => {
        setPassword('');
        setError('');
    }, [isOpen, archive]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!archive || isRestoring) return;

        if (archive.protection.passwordProtected && !password.trim()) {
            setError(t('archive.view.enterPassword'));
            return;
        }

        setIsRestoring(true);
        setError('');

        try {
            await onRestore(archive.protection.passwordProtected ? password : undefined);
            onClose();
        } catch (err) {
            setError((err as Error).message || t('components.archive.restoreFailed'));
        } finally {
            setIsRestoring(false);
        }
    };

    if (!archive) return null;

    const isPasswordProtected = archive.protection.passwordProtected;
    const groupName = typeof archive.originalGroup === 'string'
        ? t('components.archive.protectedArchive')
        : archive.originalGroup.name;

    return (
        <Dialog open={isOpen} onOpenChange={open => { if (!open && !isRestoring) onClose(); }}>
            <DialogContent
                className="w-[min(32rem,calc(100vw-2rem))] space-y-0 p-0"
                closeDisabled={isRestoring}
                onCloseAutoFocus={returnFocus ? event => {
                    event.preventDefault();
                    returnFocus();
                } : undefined}
            >
                <DialogHeader className="border-b border-border-glass bg-glass-bg px-5 py-4 pe-14 backdrop-blur-md">
                    <DialogTitle className="flex items-center gap-2">
                        <RotateCcw aria-hidden="true" className="w-5 h-5 text-primary" />
                        {t('archive.item.restoreArchive')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('components.archive.restoreDescription')}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="space-y-0">
                    <div className="px-5 py-4 space-y-4">
                        {!isPasswordProtected && (
                            <p className="text-sm text-text-strong">
                                {t('components.archive.restoreConfirm', { name: isolateBidi(groupName, 'auto') })}
                            </p>
                        )}

                        {isPasswordProtected ? (
                            <>
                                <p className="text-xs text-text-muted"><bdi>{formatDate(archive.metadata.archivedDate)}</bdi></p>
                                <ArchivePasswordNotice
                                    description={t('components.archive.encryptedRestore')}
                                    hint={archive.protection.passwordHint}
                                />
                                <ArchivePasswordField key={archive.id} value={password} onChange={setPassword} error={error} />
                            </>
                        ) : error && (
                            <p role="alert" dir="auto" className="text-sm text-danger">{error}</p>
                        )}
                    </div>

                    <DialogFooter className="px-5 py-4 border-t border-border bg-transparent">
                        <Button type="button" variant="outline" className="border-field hover:border-ring" onClick={onClose} disabled={isRestoring}>
                            {t('common.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            className="border border-field hover:border-ring hover:bg-primary-active"
                            disabled={isRestoring || (isPasswordProtected && !password.trim())}
                        >
                            {isRestoring ? (
                                <>
                                    <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
                                    {t('popup.restoreModal.restoring')}
                                </>
                            ) : (
                                <>
                                    <RotateCcw aria-hidden="true" className="w-4 h-4" />
                                    {t('common.restore')}
                                </>
                            )}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
