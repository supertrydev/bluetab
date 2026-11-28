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
import { ArchiveService } from '../../services/archive-service';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isolateBidi } from '@/i18n/bidi';

interface ArchiveDeleteModalProps {
    isOpen: boolean;
    onClose: () => void;
    archive: ArchivedGroup | null;
    onDelete: (password?: string) => Promise<void>;
    returnFocus?: () => void;
}

export function ArchiveDeleteModal({ isOpen, onClose, archive, onDelete, returnFocus }: ArchiveDeleteModalProps) {
    const { t } = useTranslation();
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isDeleting, setIsDeleting] = useState(false);
    useEffect(() => {
        if (!isOpen) {
            setPassword('');
            setError('');
        }
    }, [isOpen]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!archive) return;

        if (archive.protection.passwordProtected) {
            if (!password.trim()) {
                setError(t('archive.view.enterPassword'));
                return;
            }

            // Verify password before deleting
            setIsDeleting(true);
            setError('');

            try {
                const result = await ArchiveService.verifyArchivePassword(archive.id, password);
                if (!result.success) {
                    setError(t('archive.view.incorrectPassword'));
                    setIsDeleting(false);
                    return;
                }

                await onDelete(password);
                onClose();
            } catch (err) {
                setError((err as Error).message || t('components.archive.deleteFailed'));
            } finally {
                setIsDeleting(false);
            }
        } else {
            // No password needed
            setIsDeleting(true);
            try {
                await onDelete();
                onClose();
            } catch (err) {
                setError((err as Error).message || t('components.archive.deleteFailed'));
            } finally {
                setIsDeleting(false);
            }
        }
    };

    if (!archive) return null;

    const isPasswordProtected = archive.protection.passwordProtected;
    const groupName = typeof archive.originalGroup === 'string'
        ? t('components.archive.protectedArchive')
        : archive.originalGroup.name;

    return (
        <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
            <DialogContent
                className="w-[min(32rem,calc(100vw-2rem))] space-y-0 p-0"
                onCloseAutoFocus={returnFocus ? event => {
                    event.preventDefault();
                    returnFocus();
                } : undefined}
            >
                <DialogHeader className="border-b border-border-glass bg-glass-bg px-5 py-4 pe-14 backdrop-blur-md">
                    <DialogTitle className="flex items-center gap-2">
                        <Trash2 aria-hidden="true" className="w-5 h-5 text-danger" />
                        {t('archive.item.deleteArchive')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('components.archive.deleteDescription')}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="space-y-0">
                    <div className="px-5 py-4 space-y-4">
                        <div className="rounded-lg border border-border bg-danger-muted p-4">
                            <div className="flex items-center gap-2 text-danger mb-2">
                                <AlertTriangle aria-hidden="true" className="w-4 h-4" />
                                <span className="font-medium">{t('components.archive.permanentDeletion')}</span>
                            </div>
                            <p className="text-sm text-text-strong">
                                {t('components.archive.permanentConfirm', { name: isolateBidi(groupName, 'auto') })}
                            </p>
                        </div>

                        {isPasswordProtected ? (
                            <>
                                <ArchivePasswordNotice
                                    description={t('components.archive.encryptedDelete')}
                                    hint={archive.protection.passwordHint}
                                />
                                <ArchivePasswordField value={password} onChange={setPassword} error={error} />
                            </>
                        ) : error && (
                            <p role="alert" dir="auto" className="text-sm text-danger">{error}</p>
                        )}
                    </div>

                    <DialogFooter className="px-5 py-4 border-t border-border bg-transparent">
                        <Button type="button" variant="outline" className="border-field hover:border-ring" onClick={onClose}>
                            {t('common.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            variant="danger"
                            className="border border-field hover:border-ring"
                            disabled={isDeleting || (isPasswordProtected && !password.trim())}
                        >
                            {isDeleting ? (
                                <>
                                    <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
                                    {t('components.archive.deleting')}
                                </>
                            ) : (
                                <>
                                    <Trash2 aria-hidden="true" className="w-4 h-4" />
                                    {t('common.delete')}
                                </>
                            )}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
