/**
 * @module components/auth/LoginModal
 *
 * WHY: Modal for user authentication.
 *
 * WHAT: One button that signs in or signs up on supertry.net.
 *
 * HOW: Uses Dialog from shadcn/ui and AuthService's browser sign-in (useAuth).
 */

import { useEffect, useRef, useState } from 'react'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from '../ui/dialog'
import { Button } from '../ui/button'
import { useAuth } from './useAuth'
import { Loader2, LogIn } from 'lucide-react'
import { useTranslation } from 'react-i18next'

interface LoginModalProps {
    isOpen: boolean
    onClose: () => void
    onSuccess?: () => void
    onCloseAutoFocus?: (event: Event) => void
}

const SIGN_IN_ERROR_KEYS = {
    WINDOW_ALREADY_OPEN: 'auth.login.windowAlreadyOpen',
    NETWORK_ERROR: 'auth.login.networkError',
    RATE_LIMITED: 'auth.login.rateLimited',
    CONSENT_DENIED: 'auth.login.consentDenied',
    SIGN_IN_FAILED: 'auth.login.failed',
} as const

export function LoginModal({ isOpen, onClose, onSuccess, onCloseAutoFocus }: LoginModalProps) {
    const { t } = useTranslation()
    const { loginWithBrowser } = useAuth()
    const [isSigningIn, setIsSigningIn] = useState(false)
    const [error, setError] = useState('')
    // Closing the modal while the sign-in window is open skips the follow-up step;
    // the session is saved either way. Being unmounted is not closing: the parent
    // re-renders as signed in (and drops this modal) before this call returns.
    const dismissed = useRef(false)
    useEffect(() => {
        dismissed.current = !isOpen
    }, [isOpen])

    const handleSignIn = async () => {
        dismissed.current = false
        setError('')
        setIsSigningIn(true)
        const result = await loginWithBrowser()
        setIsSigningIn(false)
        if (dismissed.current) return

        if (result.success) {
            onSuccess?.()
            onClose()
        } else if (result.errorCode !== 'CANCELLED') {
            const key = result.errorCode && SIGN_IN_ERROR_KEYS[result.errorCode]
            setError(t(key ?? 'auth.login.failed'))
        }
    }

    const handleClose = () => {
        dismissed.current = true
        setError('')
        onClose()
    }

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
            <DialogContent className="sm:max-w-md bg-bg-1 border-border" onCloseAutoFocus={onCloseAutoFocus}>
                <DialogHeader>
                    <div className="flex items-center gap-3 mb-1">
                        <div className="p-2 rounded-lg bg-primary/10">
                            <LogIn className="h-5 w-5 text-primary" />
                        </div>
                        <DialogTitle className="text-xl text-text-strong">{t('auth.login.title')}</DialogTitle>
                    </div>
                    <DialogDescription className="text-text-muted">
                        {t('auth.login.description')}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 mt-4">
                    {error && (
                        <div role="alert" className="p-3 rounded-lg bg-danger-muted text-danger text-sm">
                            {error}
                        </div>
                    )}

                    <Button
                        type="button"
                        className="w-full bg-primary hover:bg-primary-hover text-white"
                        disabled={isSigningIn}
                        onClick={() => { void handleSignIn() }}
                    >
                        {isSigningIn ? (
                            <>
                                <Loader2 className="me-2 h-4 w-4 animate-spin" />
                                {t('auth.login.signingIn')}
                            </>
                        ) : (
                            t('auth.login.withSupertry')
                        )}
                    </Button>
                </div>

                <p className="text-xs text-text-muted text-center mt-4">
                    {t('auth.login.agreement')}
                </p>
            </DialogContent>
        </Dialog>
    )
}
