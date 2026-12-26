import type { IncomingMessage, ServerResponse } from 'node:http';
import { getApp } from '../server.ts';

let appPromise: ReturnType<typeof getApp> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appPromise) {
    appPromise = getApp();
  }
  const app = await appPromise;
  return app(req as any, res as any);
}
