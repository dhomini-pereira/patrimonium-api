import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp } from '../src/app';

let appPromise: ReturnType<typeof buildApp> | undefined;

async function getApp() {
  appPromise ??= buildApp().then(async (app) => {
    await app.ready();
    return app;
  });
  return appPromise;
}

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const app = await getApp();
  app.server.emit('request', request, response);
}
