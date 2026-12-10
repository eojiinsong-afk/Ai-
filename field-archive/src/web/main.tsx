import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Landing } from './Landing';
import { usePage } from './lib/page';
// 인터넷이 없어도 타자기체가 나오게: IBM Plex Mono 는 node_modules 안의 글꼴 파일로도 싣는다
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles/records.css';
import './styles/records-app.css';
import './styles/mono.css';
import './styles/archive13.css';

function Root() {
  return usePage() === 'archive' ? <App /> : <Landing />;
}

const qc = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
