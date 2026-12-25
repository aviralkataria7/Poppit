import os from 'node:os';
import { connect } from 'inngest/connect';
import { inngest } from '@/lib/inngest/client';
import { agentFunctions } from '@/lib/inngest/agent-tasks';
import { postFunctions } from '@/lib/inngest/publish-posts';
import { analyticsFunctions } from '@/lib/inngest/analytics';
import { videoFunctions } from '@/lib/inngest/video';
import { mediaFunctions } from '@/lib/inngest/media';
import { resendQueuedTasks } from '@/lib/orchestration/scheduler';
import { ensurePublishJobs } from '@/lib/posts/publish';
import { sleepIdleComputers } from '@/lib/sandbox/computer';

const functions = [...agentFunctions, ...postFunctions, ...analyticsFunctions, ...videoFunctions, ...mediaFunctions];

// The background worker: runs every agent task, post publishing (and the cron and campaign-end jobs) outside
// Next.js. It keeps a connection open to Inngest (the local dev server in development) and Inngest
// sends it work, so long agent runs and computer sessions aren't bound by request time limits.
//
//   Local:  npm run dev   starts the web app, the Inngest dev server and this worker together
//           (or separately: npm run dev:web, npm run inngest:dev, npm run worker)
//
// The `react-server` condition (set in the npm script) lets the app's `server-only` modules load
// outside Next.js.

async function main() {
  const connection = await connect({
    apps: [{ client: inngest, functions }],
    instanceId: `agent-worker-${os.hostname()}-${process.pid}`,
    // Agent runs are long and mostly wait on the model and the sandbox; a few at once per worker.
    maxWorkerConcurrency: Number(process.env.WORKER_CONCURRENCY) || 10,
  });
  console.log(`Agent worker connected (${connection.connectionId}), serving ${functions.length} functions.`);

  // Tasks queued while no worker (or no Inngest dev server) was running never got their event
  // through: send them again now, and keep checking every minute, so a task never stays stuck in
  // "Up next" after the dev server or worker restarts. Safe: a run can only start once.
  const heal = async (olderThanMs: number, checkPosts: boolean) => {
    try {
      const resent = await resendQueuedTasks({ olderThanMs });
      if (resent) console.log(`Re-sent ${resent} waiting task${resent === 1 ? '' : 's'} to Inngest.`);
    } catch (error) {
      console.error('Re-sending queued tasks failed:', error instanceof Error ? error.message : error);
    }
    // Local Chrome browsers idle for a few minutes are closed (their logins are kept).
    await sleepIdleComputers().catch((error) => console.error('Closing idle browsers failed:', error instanceof Error ? error.message : error));
    // Scheduled posts due soon (or overdue) get their publish job, in case it was lost. Only at
    // startup: it reads every scheduled post, so running it each minute used up Firestore's daily
    // read quota. The 5-minute cron (lib/inngest/publish-posts.ts) does the same check after that.
    if (!checkPosts) return;
    try {
      const posts = await ensurePublishJobs();
      if (posts) console.log(`Made sure ${posts} scheduled post${posts === 1 ? ' has' : 's have'} a publish job.`);
    } catch (error) {
      console.error('Queuing scheduled posts failed:', error instanceof Error ? error.message : error);
    }
  };
  await heal(0, true);
  const timer = setInterval(() => void heal(90_000, false), 60_000);
  timer.unref();
  await connection.closed;
  console.log('Agent worker disconnected.');
}

main().catch((error) => {
  console.error('Agent worker failed to start:', error);
  process.exit(1);
});
