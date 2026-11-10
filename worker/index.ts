import os from 'node:os';
import { connect } from 'inngest/connect';
import { inngest } from '@/lib/inngest/client';
import { agentFunctions } from '@/lib/inngest/agent-tasks';

// The background worker: runs every agent task (and the cron and campaign-end jobs) outside
// Next.js. It keeps a connection open to Inngest (the local dev server in development) and Inngest
// sends it work, so long agent runs and computer sessions aren't bound by request time limits.
//
//   Local:  npx inngest-cli@latest dev        (Inngest dev server)
//           npm run worker                     (this process; reads .env)
//
// The `react-server` condition (set in the npm script) lets the app's `server-only` modules load
// outside Next.js.

async function main() {
  const connection = await connect({
    apps: [{ client: inngest, functions: agentFunctions }],
    instanceId: `agent-worker-${os.hostname()}-${process.pid}`,
    // Agent runs are long and mostly wait on the model and the sandbox; a few at once per worker.
    maxWorkerConcurrency: Number(process.env.WORKER_CONCURRENCY) || 10,
  });
  console.log(`Agent worker connected (${connection.connectionId}), serving ${agentFunctions.length} functions.`);
  await connection.closed;
  console.log('Agent worker disconnected.');
}

main().catch((error) => {
  console.error('Agent worker failed to start:', error);
  process.exit(1);
});
