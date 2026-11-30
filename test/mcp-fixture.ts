import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { TicketMate } from '../src/service.js';
import { FakeCredentials, FakeSupervisor } from './helpers.js';
import { readFileSync } from 'node:fs';

const service = new TicketMate(new Store(process.argv[2]!), new FakeCredentials(), new FakeSupervisor(), async () => {},
  async () => ({ aliases: ['devbox', 'devbox2'], failed: [], error: false }));
serveStdio(() => createServer(service, readFileSync('ui/panel.html', 'utf8')));
