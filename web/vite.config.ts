import { realpathSync } from 'node:fs'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import istanbul from 'vite-plugin-istanbul'
import react from '@vitejs/plugin-react'

// The UI talks to the local agent server over /api and /ws; Vite proxies both in dev so
// there is one origin and hot reload keeps working.
const API_PORT = process.env.API_PORT ?? 8787
/** The e2e workers share one Vite, each with a server of its own: the page's sl-api cookie names its port. */
function perWorker(proxy: any) {
  if (!process.env.E2E_SHARED_UI) return
  const port = (request: { headers: { cookie?: string } }) => /(?:^|;\s*)sl-api=(\d{4,5})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1]
  const web = proxy.web.bind(proxy), ws = proxy.ws.bind(proxy)
  proxy.web = (request: any, response: any, options = {}) => web(request, response, port(request) ? { ...options, target: `http://127.0.0.1:${port(request)}` } : options)
  proxy.ws = (request: any, socket: any, head: any, options = {}) => ws(request, socket, head, port(request) ? { ...options, target: `ws://127.0.0.1:${port(request)}` } : options)
}

export default defineConfig({
  plugins: [
    react(),
    // Instrumented only for the UI test run; nyc enforces component coverage from it.
    ...(process.env.VITE_COVERAGE ? [istanbul({ include: 'src/**/*', extension: ['.ts', '.tsx'], forceBuildInstrument: true })] : []),
  ],
  server: {
    port: 5273,
    // A worktree may link node_modules from elsewhere; Monaco's icon font is served from there.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync('node_modules')] },
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${API_PORT}`, configure: perWorker },
      '/terminal': { target: `ws://127.0.0.1:${API_PORT}`, ws: true, configure: perWorker },
      '/ws': { target: `ws://127.0.0.1:${API_PORT}`, ws: true, configure: perWorker },
    },
  },
})
