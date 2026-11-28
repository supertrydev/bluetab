import { useContext, useSyncExternalStore, type ReactNode } from 'react';
// @ts-expect-error -- react-responsive-masonry has no type declarations
import Masonry from 'react-responsive-masonry';
import { ManagerWidthContext } from '@/hooks/manager-width';

const COLUMN_BREAKPOINTS = [900, 1350, 1800];

function subscribeToViewport(onResize: () => void) {
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
}

function noSubscription() {
    return () => {};
}

export function ManagerMasonry({ children, sequential }: { children: ReactNode; sequential: boolean }) {
    const managerWidth = useContext(ManagerWidthContext);
    const width = useSyncExternalStore(
        managerWidth === undefined ? subscribeToViewport : noSubscription,
        () => managerWidth ?? window.innerWidth,
    );
    // ResponsiveMasonry applied each breakpoint strictly above its listed width.
    const columns = 1 + COLUMN_BREAKPOINTS.filter(breakpoint => width > breakpoint).length;

    return (
        <div>
            <Masonry columnsCount={columns} gutter="10px" sequential={sequential}>
                {children}
            </Masonry>
        </div>
    );
}
