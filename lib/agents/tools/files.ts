import 'server-only';
import path from 'node:path';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { listDir, mimeFor, readBytes, readText, removePath, writeText } from '@/lib/sandbox/files';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import { ctxOf } from '../context';
import { useSandbox } from '../sandbox-access';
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
      const sandbox = await useSandbox(ctx, args.action === 'upload' ? `Uploading ${path.posix.basename(args.path)}` : `${args.action === 'write' ? 'Saving' : 'Reading'} files`);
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
