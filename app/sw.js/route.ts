import { serviceWorkerSource } from '@/lib/pwa/sw-source';

// A new deployment gets a new worker version, which retires old caches.
const VERSION = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_BUILD_ID || 'dev').slice(0, 12);

export function GET() {
  return new Response(serviceWorkerSource(VERSION), {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      // Browsers must always check for a newer worker.
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/',
    },
  });
}
