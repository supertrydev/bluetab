import { Toaster } from '@/components/Toast';
import { savedAddressLinkHandlers } from '@/components/saved-address-feedback';
import React, { useState, useEffect, useRef } from 'react';
import { Loader2, StickyNote } from 'lucide-react';
import { FALLBACK_FAVICON } from '@/utils/favicon';
import { ArchivedGroup } from '../../../types/archive';
import type { TabGroup } from '@/types/models';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ArchivePasswordField, ArchivePasswordNotice } from '@/components/archive-modal/ArchivePasswordField';
import { formatDateTime } from '@/i18n/format';
import { ArchiveService } from '../../../services/archive-service';
import { useTranslation } from 'react-i18next';

const ARCHIVE_VIEW_TOASTER = 'archive-view';

interface ArchiveViewModalProps {
    isOpen: boolean;
    onClose: () => void;
    archive: ArchivedGroup | null;
    returnFocus?: () => void;
    unlockedGroup?: TabGroup;
    onUnlock?: (archive: ArchivedGroup) => void;
}

export function ArchiveViewModal({ isOpen, onClose, archive, returnFocus, unlockedGroup, onUnlock }: ArchiveViewModalProps) {
    const { t } = useTranslation();
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isVerifying, setIsVerifying] = useState(false);
    const [decryptedArchive, setDecryptedArchive] = useState<ArchivedGroup | null>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const verification = useRef(0);

    useEffect(() => {
        verification.current += 1;
        setPassword('');
        setError('');
        setIsVerifying(false);
        let visibleArchive = null;
        if (isOpen && archive) {
            if (unlockedGroup) visibleArchive = { ...archive, originalGroup: unlockedGroup };
            else if (!archive.protection.passwordProtected) visibleArchive = archive;
        }
        setDecryptedArchive(visibleArchive);
    }, [isOpen, archive, unlockedGroup]);

    useEffect(() => {
        if (archive?.protection.passwordProtected && decryptedArchive) titleRef.current?.focus();
    }, [archive, decryptedArchive]);

    const handlePasswordSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!archive || !password.trim()) {
            setError(t('archive.view.enterPassword'));
            return;
        }

        const request = ++verification.current;
        setIsVerifying(true);
        setError('');

        try {
            const result = await ArchiveService.verifyArchivePassword(archive.id, password);
            if (request !== verification.current) return;
            if (result.success && result.decryptedArchive) {
                if (onUnlock) {
                    onUnlock(result.decryptedArchive);
                    onClose();
                    return;
                }
                setDecryptedArchive(result.decryptedArchive);
                setPassword('');
            } else if (onUnlock) {
                setError(t('archive.view.incorrectPassword'));
            } else {
                setError(result.error || t('archive.view.incorrectPassword'));
            }
        } catch {
            if (request === verification.current) setError(t('archive.view.verifyFailed'));
        } finally {
            if (request === verification.current) setIsVerifying(false);
        }
    };

    const formatDate = (timestamp: number) => {
        return formatDateTime(timestamp);
    };

    const isPasswordProtected = archive?.protection.passwordProtected;
    const shouldShowPassword = isPasswordProtected && !decryptedArchive;

    return (
        <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
            <DialogContent
                className="max-w-2xl space-y-0 p-0"
                aria-describedby={undefined}
                onCloseAutoFocus={returnFocus ? event => {
                    event.preventDefault();
                    returnFocus();
                } : undefined}
            >
                <Toaster id={ARCHIVE_VIEW_TOASTER} richColors />
                <DialogHeader className="border-b border-border-glass bg-glass-bg px-5 py-4 pe-14 backdrop-blur-md">
                    <DialogTitle ref={titleRef} tabIndex={-1} className="break-words">
                        <bdi dir="auto">
                            {decryptedArchive
                                ? (typeof decryptedArchive.originalGroup === 'string' ? t('archive.item.protectedArchive') : decryptedArchive.originalGroup.name)
                                : t('archive.view.viewArchive')}
                        </bdi>
                    </DialogTitle>
                </DialogHeader>

                {shouldShowPassword ? (
                    <form onSubmit={handlePasswordSubmit} className="space-y-4 p-5">
                        <ArchivePasswordNotice
                            description={t('archive.view.encryptedDescription')}
                            hint={archive.protection.passwordHint}
                        />
                        <ArchivePasswordField key={archive.id} value={password} onChange={setPassword} error={error} />

                        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 sm:gap-3">
                            <Button type="button" variant="outline" onClick={onClose} className="w-full border-field hover:border-ring sm:w-auto">
                                {t('common.cancel')}
                            </Button>
                            <Button type="submit" disabled={isVerifying || !password.trim()} className="w-full border border-field hover:border-ring hover:bg-primary-active sm:w-auto">
                                {isVerifying ? (
                                    <>
                                        <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
                                        {t('archive.view.verifying')}
                                    </>
                                ) : (
                                    t('archive.view.unlock')
                                )}
                            </Button>
                        </div>
                    </form>
                ) : decryptedArchive && typeof decryptedArchive.originalGroup !== 'string' ? (
                    <div className="space-y-4 p-5">
                        {/* Archive Info */}
                        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
                            <dt className="text-text-muted">{t('archive.view.archived')}</dt>
                            <dd className="text-text-strong"><bdi dir="ltr">{formatDate(decryptedArchive.metadata.archivedDate)}</bdi></dd>
                            {decryptedArchive.metadata.archiveReason && (
                                <>
                                    <dt className="text-text-muted">{t('archive.view.reason')}</dt>
                                    <dd className="break-words text-text-strong">
                                        <bdi dir="auto">{decryptedArchive.metadata.archiveReason}</bdi>
                                    </dd>
                                </>
                            )}
                        </dl>

                        {/* Notes */}
                        {decryptedArchive.originalGroup.notes && (
                            <div className="rounded-lg border border-border bg-bg-1 p-4">
                                <div className="flex items-center gap-2 text-sm text-text-muted mb-1">
                                    <StickyNote aria-hidden="true" className="w-4 h-4" />
                                    <span>{t('archive.view.note')}</span>
                                </div>
                                <p dir="auto" className="text-sm text-text-strong whitespace-pre-wrap break-words">
                                    {decryptedArchive.originalGroup.notes}
                                </p>
                            </div>
                        )}

                        {/* Tabs List */}
                        <div>
                            <h3 className="text-sm font-medium text-text-strong mb-3">
                                {t('archive.view.tabsTitle', { count: decryptedArchive.originalGroup.tabs.length })}
                            </h3>
                            <ul className="flex flex-col gap-0.5 rounded-lg border border-border bg-bg-1 p-2">
                                {decryptedArchive.originalGroup.tabs.map((tab, index) => (
                                    <li key={index}>
                                        <a
                                            href={tab.url}
                                            {...savedAddressLinkHandlers(tab.url, ARCHIVE_VIEW_TOASTER)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title={tab.url}
                                            className="flex min-h-10 min-w-0 items-center gap-3 rounded-sm px-2.5 py-1.5 transition-colors duration-fast hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                        >
                                            <img
                                                src={tab.favicon || FALLBACK_FAVICON}
                                                alt=""
                                                className="h-4 w-4 shrink-0 rounded-xs"
                                                onError={(e) => {
                                                    e.currentTarget.src = FALLBACK_FAVICON;
                                                }}
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium text-text-strong">
                                                    <bdi dir="auto">{tab.title}</bdi>
                                                </span>
                                                <span className="block truncate text-xs text-text-muted">
                                                    <bdi dir="ltr">{tab.url}</bdi>
                                                </span>
                                            </span>
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        <div className="flex justify-end">
                            <Button variant="outline" onClick={onClose} className="w-full border-field hover:border-ring sm:w-auto">
                                {t('common.close')}
                            </Button>
                        </div>
                    </div>
                ) : null}
            </DialogContent>
        </Dialog>
    );
}
