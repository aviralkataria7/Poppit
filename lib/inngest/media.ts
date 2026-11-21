import { NonRetriableError } from 'inngest';
import { inngest } from './client';
import { DRIVE_IMPORT_EVENT, importDriveFile, type DriveImportData } from '@/lib/drive/import';
import { DriveFileError } from '@/lib/drive/files';
import { notify } from '@/lib/notifications';

// Copying files the user picked from Google Drive into their Media library, in the background
// (a few at a time per user: videos are large).

export const importFromDrive = inngest.createFunction(
  {
    id: 'import-drive-media',
    name: 'Import a file from Google Drive',
    retries: 2,
    concurrency: [{ key: 'event.data.uid', limit: 3 }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as DriveImportData;
      await notify(data.uid, { kind: 'post_failed', title: 'A Google Drive file couldn’t be imported', body: error.message, href: '/dashboard/media', campaignId: data.campaignId }).catch(() => {});
    },
  },
  { event: DRIVE_IMPORT_EVENT },
  async ({ event, step }) => {
    const { uid, campaignId, fileId } = event.data as DriveImportData;
    return step.run('import', async () => {
      try {
        return await importDriveFile(uid, campaignId, fileId);
      } catch (error) {
        // A file Poppit can't read (deleted, unshared, too large) won't succeed on a retry.
        if (error instanceof DriveFileError) throw new NonRetriableError(error.message);
        throw error;
      }
    });
  },
);

export const mediaFunctions = [importFromDrive];
