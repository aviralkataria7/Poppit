import 'server-only';
import path from 'node:path';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { listDir, mimeFor, readBytes, readText, removePath, writeText } from '@/lib/sandbox/files';
import { listCampaignFiles, readCampaignFile, removeCampaignFile, writeCampaignFile } from '@/lib/sandbox/campaign-files';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import { ctxOf } from '../context';
import { reportStep, useSandbox } from '../sandbox-access';
import { browserProvider } from '@/lib/sandbox/computer';
import { withUpdates } from '../guidance';

// file_storage: the campaign's files. Everything lives under /campaign in the sandbox:
//   /campaign/research  notes and findings     /campaign/assets  images and media
//   /campaign/output    finished deliverables
// `upload` copies a file to ImageKit and returns a permanent URL to put in report_result.

const params = z.object({
  action: z.enum(['read', 'write', 'list', 'delete', 'upload']),
  path: z.string().describe('A path under /campaign, e.g. "/campaign/output/captions.md" (relative paths are under /campaign).'),
  content: z.string().nullable().describe('write: the text to save.'),
});

export const fileStorageTool = tool({
  name: 'file_storage',
  description:
    'Read, write, list and delete files in the campaign folders (/campaign/research, /campaign/assets, /campaign/output), and upload a file to get a permanent URL. Files carry over to teammates and later tasks.',
  parameters: params,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    return withUpdates(ctx, await fileAction(ctx, args));
  },
});

async function fileAction(ctx: ReturnType<typeof ctxOf>, args: z.infer<typeof params>): Promise<string> {
    try {
      const step = args.action === 'upload' ? `Uploading ${path.posix.basename(args.path)}` : `${args.action === 'write' ? 'Saving' : 'Reading'} files`;
      // Local Chrome has no desktop: the /campaign folder is kept in the database (no browser needed).
      if (browserProvider() === 'local') {
        if (!ctx.campaignId) return 'File storage needs a campaign.';
        await reportStep(ctx, step);
        return await localFileAction(ctx, args);
      }
      const sandbox = (await useSandbox(ctx, step)).sandbox;
      if (!sandbox) return 'File storage is not available on this computer.';
      switch (args.action) {
        case 'read':
          return await readText(sandbox, args.path);
        case 'write': {
          if (args.content === null) return 'write needs content.';
          const saved = await writeText(sandbox, args.path, args.content);
          return `Saved ${saved}.`;
        }
        case 'list': {
          const entries = await listDir(sandbox, args.path);
          return entries.length ? entries.map((e) => `${e.type === 'dir' ? '[dir] ' : ''}${e.path}${e.type === 'dir' ? '' : ` (${e.size} bytes)`}`).join('\n') : '(empty)';
        }
        case 'delete':
          return `Deleted ${await removePath(sandbox, args.path)}.`;
        case 'upload': {
          const bytes = await readBytes(sandbox, args.path);
          const name = path.posix.basename(args.path);
          const stored = await uploadFile({ data: bytes, name, folder: storageFolder(ctx.uid, ctx.campaignId, 'files'), mimeType: mimeFor(name), tags: [ctx.agentType] });
          return JSON.stringify({ url: stored.url, name: stored.name, mimeType: mimeFor(name), size: stored.size, sandboxPath: args.path });
        }
      }
    } catch (error) {
      return `File error: ${error instanceof Error ? error.message : String(error)}`;
    }
}

/** The same actions on the database-backed /campaign folder (lib/sandbox/campaign-files.ts). */
async function localFileAction(ctx: ReturnType<typeof ctxOf>, args: z.infer<typeof params>): Promise<string> {
  const campaignId = ctx.campaignId!;
  switch (args.action) {
    case 'read': {
      const text = await readCampaignFile(campaignId, args.path);
      return text.length > 20_000 ? `${text.slice(0, 20_000)}\n…(truncated)` : text;
    }
    case 'write': {
      if (args.content === null) return 'write needs content.';
      return `Saved ${await writeCampaignFile(campaignId, args.path, args.content)}.`;
    }
    case 'list': {
      const entries = await listCampaignFiles(campaignId, args.path);
      return entries.length ? entries.map((e) => `${e.type === 'dir' ? '[dir] ' : ''}${e.path}${e.type === 'dir' ? '' : ` (${e.size} bytes)`}`).join('\n') : '(empty)';
    }
    case 'delete':
      return `Deleted ${await removeCampaignFile(campaignId, args.path)}.`;
    case 'upload': {
      const text = await readCampaignFile(campaignId, args.path);
      const name = path.posix.basename(args.path);
      const stored = await uploadFile({ data: new TextEncoder().encode(text), name, folder: storageFolder(ctx.uid, ctx.campaignId, 'files'), mimeType: mimeFor(name), tags: [ctx.agentType] });
      return JSON.stringify({ url: stored.url, name: stored.name, mimeType: mimeFor(name), size: stored.size, sandboxPath: args.path });
    }
  }
}
