import './style.css';
import { mountSearch } from './controller';
import { QUICK_SEARCH_VIEW } from './protocol';

const token = location.hash.slice(1);
if (token) mountSearch(chrome.runtime.connect({ name: QUICK_SEARCH_VIEW + token }));
