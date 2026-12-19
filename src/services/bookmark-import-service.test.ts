/** @jest-environment jsdom */
import { webcrypto } from 'node:crypto';
import { analyzeImportFile } from './import-format-service';

beforeAll(() => {
  if (!globalThis.crypto?.randomUUID) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});

const read = (content: string) => analyzeImportFile({
  fileName: 'bookmarks.html', content, existingGroups: [], duplicateHandling: 'allow',
});
const summary = (content: string) => read(content).groups?.map(group => [group.name, group.tabs.map(tab => tab.title)]);

it('reads nested folders from a file exported by Chrome', () => {
  expect(summary(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://one.example/" ADD_DATE="1">One</A>
        <DT><H3 ADD_DATE="1">Recipes</H3>
        <DL><p>
            <DT><A HREF="https://soup.example/" ADD_DATE="1">Soup</A>
            <DT><A HREF="https://bread.example/" ADD_DATE="1">Bread</A>
        </DL><p>
        <DT><A HREF="https://two.example/" ADD_DATE="1">Two</A>
    </DL><p>
    <DT><H3 ADD_DATE="1">Empty</H3>
    <DL><p>
    </DL><p>
    <DT><H3 ADD_DATE="1">Other bookmarks</H3>
    <DL><p>
        <DT><A HREF="https://three.example/" ADD_DATE="1">Three</A>
    </DL><p>
</DL><p>`)).toEqual([
    ['Bookmarks bar', ['One', 'Two']], ['Recipes', ['Soup', 'Bread']], ['Other bookmarks', ['Three']],
  ]);
});

it('keeps links that Firefox writes outside any folder', () => {
  expect(summary(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks Menu</H1>
<DL><p>
    <DT><A HREF="https://loose.example/">Loose</A>
    <DT><A HREF="place:type=6&sort=14">Recent Tags</A>
    <HR>    <DT><H3>Bookmarks Toolbar</H3>
    <DD>Add bookmarks to this folder
    <DL><p>
        <DT><A HREF="https://bar.example/">Bar</A>
    </DL><p>
</DL>`)).toEqual([['Bookmarks Menu', ['Loose']], ['Bookmarks Toolbar', ['Bar']]]);
});

it('reads files that close their tags', () => {
  expect(summary('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><H3>Work</H3></DT><DL><DT><A HREF="https://work.example/">Plan</A></DT></DL></DL>'))
    .toEqual([['Work', ['Plan']]]);
});
