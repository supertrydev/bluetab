export function normalizeUrl(url: string): string {
    try {
        const parsed = new URL(url);
        if (!parsed.hash) parsed.hash = '';
        // URLSearchParams.sort is stable and sorts by name, preserving repeated-value order.
        parsed.searchParams.sort();
        return parsed.toString();
    } catch {
        return url;
    }
}

export function extractDomain(url: string): string {
    try {
        return new URL(url).hostname;
    } catch {
        return '';
    }
}
