import * as fs from 'fs';
import * as path from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import { initI18n } from '@/i18n';
import { McpConnectGuide } from '../mcp/McpConnectGuide';

const COMPONENT_FILE = path.resolve(__dirname, '../MCPServerSection.tsx');
const source = fs.readFileSync(COMPONENT_FILE, 'utf-8');

describe('MCPServerSection direct-enable contract', () => {
  it('does not import or render SnapshotConsentModal', () => {
    expect(source).not.toContain("import { SnapshotConsentModal }");
    expect(source).not.toContain('<SnapshotConsentModal');
  });

  it('does not gate enablement on mcp_server_consent_given_at', () => {
    expect(source).not.toContain("Storage.get<number>('mcp_server_consent_given_at')");
    expect(source).not.toContain('setConsentModalOpen(true)');
  });
});

describe('Claude connection guide', () => {
  const serverUrl = 'https://mcp.example.test/api/mcp';

  beforeAll(async () => {
    await initI18n({ language: 'en' });
  });

  it('links to the Claude directory and gives the two connection steps', () => {
    const markup = renderToStaticMarkup(<McpConnectGuide url={serverUrl} />);

    expect(markup).toMatch(/<a href="https:\/\/claude\.ai\/directory\/connectors\/bluetab"[^>]*>Open Bluetab in Claude/);
    expect(markup).toMatch(/<ol[^>]*><li>Select Connect\.<\/li><li>Sign in to Supertry and approve access\.<\/li><\/ol>/);
  });

  it('shows the configured server URL in the custom connector fallback', () => {
    const markup = renderToStaticMarkup(<McpConnectGuide url={serverUrl} />);

    expect(markup).toMatch(/<p[^>]*>[^<]*Add custom connector[^<]*<[^>]+>https:\/\/mcp\.example\.test\/api\/mcp</);
  });
});

describe('ChatGPT connection guide placement', () => {
  it('keeps the directory link in the ChatGPT tab behind the Pro gate', () => {
    const guide = fs.readFileSync(path.resolve(__dirname, '../mcp/McpConnectGuide.tsx'), 'utf-8');
    const chatgptTab = guide.match(/<TabsContent value="chatgpt"[^>]*>([\s\S]*?)<\/TabsContent>/)?.[1];

    expect(source).not.toContain('CHATGPT_DIRECTORY_URL');
    expect(source.indexOf('if (!isPro)')).toBeLessThan(source.indexOf('<McpConnectGuide'));
    expect(chatgptTab).toContain('href={CHATGPT_DIRECTORY_URL}');
    expect(chatgptTab).not.toContain('chatgptNote');
  });
});
