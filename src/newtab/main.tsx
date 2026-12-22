import ReactDOM from 'react-dom/client';
import NewTab from './NewTab';
import { NEW_TAB_FOCUS } from './identity';
import { initializeNewTabTextSize } from './text-size';
import '../styles/tailwind.css';
import '../quick-search/style.css';
import './style.css';

const query = document.querySelector<HTMLInputElement>('#query')!;
const earlyKeys: string[] = [];
const clearKeys = () => {
    earlyKeys.length = 0;
    document.getElementById('newtab-home')!.hidden = !!query.value.trim();
};

function captureKey(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return;
    const actionMenu = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
    if (actionMenu) {
        event.preventDefault();
        if (query.value && earlyKeys.length < 32) earlyKeys.push('Ctrl+K');
    } else if (!query.value) return;
    else if (event.key === 'Escape') {
        event.preventDefault();
        query.value = '';
        clearKeys();
    } else if (['Enter', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        if (earlyKeys.length < 32) earlyKeys.push(event.key);
    }
}

query.addEventListener('input', clearKeys);
query.addEventListener('keydown', captureKey);
function focusSearch() {
    const note = document.querySelector<HTMLTextAreaElement>('#note:not([hidden])');
    (note ?? query).focus({ preventScroll: true });
}

chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || message?.action !== NEW_TAB_FOCUS) return;
    void chrome.tabs.getCurrent().then(tab => {
        if (tab?.id === message.tabId) focusSearch();
    }).catch(() => {});
});
document.addEventListener('keydown', event => {
    if (!event.isComposing && event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        focusSearch();
    }
});

ReactDOM.createRoot(document.getElementById('newtab-home')!).render(<NewTab />);
void initializeNewTabTextSize();
requestAnimationFrame(() => requestAnimationFrame(() => {
    void import('../quick-search/controller').then(({ mountSearch }) => {
        query.removeEventListener('input', clearKeys);
        query.removeEventListener('keydown', captureKey);
        mountSearch(undefined, earlyKeys);
    });
}));
