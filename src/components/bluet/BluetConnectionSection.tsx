/**
 * @module components/bluet/BluetConnectionSection
 *
 * WHY: Display Bluet bridge connection status in Account page.
 *
 * WHAT: Shows connection state, username, stats, and connect/disconnect actions.
 *       Connects through the browser's sign-in window: Bluet hands the bridge
 *       token back to the extension, nothing is copied or pasted.
 *
 * HOW: Uses BluetBridgeService for data and actions, useAuth for Pro check.
 */

import { useState, useEffect } from 'react'
import { Button } from '../ui/button'
import { useAuth } from '../auth/useAuth'
import { BluetBridgeService } from '../../services/bluet-bridge-service'
import { ToastManager } from '../Toast'
import { ConfirmModal } from '../ConfirmModal'
import type { BluetBridgeStatus } from '../../types/bluet'
import { bluetErrorMessage } from './bluet-error-message'
import { useTranslation } from 'react-i18next'
import { isolateBidi } from '@/i18n/bidi'
import {
    Link2,
    Link2Off,
    ExternalLink,
    RefreshCw,
    Lock,
    FileText,
    LinkIcon,
    AlertTriangle,
    BadgeCheck,
} from 'lucide-react'

export function BluetConnectionSection() {
    const { t } = useTranslation()
    const { isPro } = useAuth()
    const [status, setStatus] = useState<BluetBridgeStatus>({ connected: false })
    const [isLoading, setIsLoading] = useState(true)
    const [isSigningIn, setIsSigningIn] = useState(false)
    const [confirmDisconnect, setConfirmDisconnect] = useState(false)
    const [isDisconnecting, setIsDisconnecting] = useState(false)

    useEffect(() => {
        loadStatus()
    }, [])

    const loadStatus = async () => {
        setIsLoading(true)
        try {
            const bridgeData = await BluetBridgeService.getBridgeData()
            if (bridgeData) {
                // Start with local data (always available)
                const localStatus: BluetBridgeStatus = {
                    connected: true,
                    username: bridgeData.bluet.username,
                }

                // Try to enrich with API stats (may fail if offline)
                try {
                    const apiStatus = await BluetBridgeService.getStatus()
                    if (apiStatus.connected) {
                        setStatus({
                            ...localStatus,
                            ...apiStatus,
                            username: apiStatus.username || localStatus.username,
                        })
                    } else {
                        // Token expired or connection revoked: getStatus cleared it
                        setStatus({ connected: false })
                    }
                } catch {
                    setStatus(localStatus)
                }
            } else {
                setStatus({ connected: false })
            }
        } catch {
            setStatus({ connected: false })
        }
        setIsLoading(false)
    }

    const handleSignIn = async () => {
        setIsSigningIn(true)
        try {
            const result = await BluetBridgeService.signIn()
            if (result.success) {
                ToastManager.getInstance().success(t('components.bluetConnection.connected'))
                await loadStatus()
            } else if (!result.cancelled) {
                ToastManager.getInstance().error(
                    bluetErrorMessage(key => t(key), result, t('components.bluetConnection.invalidToken'))
                )
            }
        } finally {
            setIsSigningIn(false)
        }
    }

    const handleDisconnect = async () => {
        setIsDisconnecting(true)
        await BluetBridgeService.disconnect()
        setIsDisconnecting(false)
        setConfirmDisconnect(false)
        setStatus({ connected: false })
        ToastManager.getInstance().info(t('components.bluetConnection.disconnected'))
    }

    const handleOpenBluet = () => {
        if (status.username) {
            chrome.tabs.create({ url: `https://bluet.in/${status.username}` })
        }
    }

    return (
        <div className="space-y-4">
            {/* Section Header */}
            <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-primary/10">
                    <Link2 className="h-5 w-5 text-primary" />
                </div>
                <h3 className="text-base font-semibold text-text-strong">{t('components.bluetConnection.title')}</h3>
            </div>

            <div className="rounded-xl bg-bg-1 border border-border shadow-sm overflow-hidden">
                {!isPro ? (
                    /* Pro required state */
                    <div className="p-6 text-center">
                        <div className="w-12 h-12 rounded-full bg-bg-2 flex items-center justify-center mx-auto mb-3">
                            <Lock className="h-6 w-6 text-text-muted" />
                        </div>
                        <p className="text-sm text-text-muted">
                            {t('options.manager.shareToBluetRequiresPro')}
                        </p>
                    </div>
                ) : isLoading ? (
                    /* Loading state */
                    <div className="flex items-center justify-center py-8">
                        <RefreshCw className="h-5 w-5 animate-spin text-text-muted" />
                    </div>
                ) : status.connected ? (
                    /* Connected state */
                    <div className="divide-y divide-border">
                        <div className="p-5">
                            <div className="flex items-center justify-between">
                                <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                        <div className="w-2 h-2 rounded-full bg-success" />
                                        <span className="font-medium text-text-strong">
                                            {t('components.bluetConnection.connectedAs', {
                                                username: isolateBidi(status.username ?? '', 'auto'),
                                            })}
                                        </span>
                                    </div>
                                    <button
                                        onClick={handleOpenBluet}
                                        className="flex items-center gap-1.5 text-sm text-primary hover:underline ms-4"
                                    >
                                        <bdi dir="ltr">bluet.in/{status.username}</bdi>
                                        <ExternalLink className="h-3 w-3" />
                                    </button>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setConfirmDisconnect(true)}
                                    className="border-border text-text hover:bg-accent hover:text-text-strong"
                                >
                                    <Link2Off className="h-3.5 w-3.5" />
                                    {t('components.bluetConnection.disconnect')}
                                </Button>
                            </div>
                        </div>

                        {status.access === false && status.accessReason !== 'unavailable' ? (
                            <div
                                role="status"
                                className="px-5 py-3 flex items-start gap-2 text-sm text-warning bg-warning-muted"
                            >
                                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                                <span>
                                    {status.accessReason === 'linked_elsewhere'
                                        ? t('components.bluetConnection.errors.linkedElsewhere')
                                        : t('components.bluetConnection.noAccess')}
                                </span>
                            </div>
                        ) : status.bluetabPro ? (
                            <div className="px-5 py-3 flex items-center gap-2 text-sm text-text-muted">
                                <BadgeCheck className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                                <span>{t('components.bluetConnection.includedWithBluetabPro')}</span>
                            </div>
                        ) : null}

                        {/* Stats */}
                        {(status.totalPages !== undefined || status.totalLinks !== undefined) && (
                            <div className="px-5 py-3 bg-bg-0/50">
                                <div className="flex items-center gap-4 text-sm text-text-muted">
                                    {status.totalPages !== undefined && (
                                        <span className="flex items-center gap-1.5">
                                            <FileText className="h-3.5 w-3.5" />
                                            {t('components.bluetConnection.sharedPages', { count: status.totalPages })}
                                        </span>
                                    )}
                                    {status.totalLinks !== undefined && (
                                        <span className="flex items-center gap-1.5">
                                            <LinkIcon className="h-3.5 w-3.5" />
                                            {t('components.bluetConnection.links', { count: status.totalLinks })}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                ) : (
                    /* Disconnected state */
                    <div className="p-6 text-center">
                        <div className="w-12 h-12 rounded-full bg-bg-2 flex items-center justify-center mx-auto mb-3">
                            <Link2 className="h-6 w-6 text-text-muted" />
                        </div>
                        <p className="text-sm text-text-muted mb-4">
                            {t('components.bluetConnection.shareDescription')}
                        </p>
                        <Button
                            onClick={handleSignIn}
                            disabled={isSigningIn}
                            className="bg-primary hover:bg-primary-hover text-white shadow-sm"
                        >
                            {isSigningIn ? (
                                <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                                <Link2 className="h-4 w-4" aria-hidden="true" />
                            )}
                            {t('components.bluetConnection.connect')}
                        </Button>
                        {isSigningIn && (
                            <p role="status" className="mt-3 text-xs text-text-muted">
                                {t('components.bluetConnection.signingIn')}
                            </p>
                        )}
                    </div>
                )}
            </div>

            <ConfirmModal
                isOpen={confirmDisconnect}
                title={t('components.bluetConnection.disconnectConfirmTitle')}
                message={t('components.bluetConnection.disconnectConfirmMessage')}
                confirmText={t('components.bluetConnection.disconnectConfirmAction')}
                onConfirm={() => {
                    if (!isDisconnecting) void handleDisconnect()
                }}
                onCancel={() => setConfirmDisconnect(false)}
                type="danger"
            />
        </div>
    )
}
