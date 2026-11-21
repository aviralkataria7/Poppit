import { getCurrentUser } from '@/lib/session';
import { driveAccessToken, googleProjectNumber, pickerConfigured } from '@/lib/drive/auth';

// GET /api/drive/picker — what the browser needs to open Google's file picker: a short-lived
// access token (drive.file only: it can't read anything but the files the user picks), the
// Picker's browser API key and the project number (so picked files become usable by Poppit).

export const runtime = 'nodejs';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!pickerConfigured()) return Response.json({ error: 'Google Drive picking isn’t set up yet. You can paste a Drive link shared as “Anyone with the link” instead.' }, { status: 503 });
  try {
    const accessToken = await driveAccessToken(user.uid);
    if (!accessToken) return Response.json({ error: 'Connect Google Drive first.', needsDrive: true }, { status: 409 });
    return Response.json({ accessToken, apiKey: process.env.GOOGLE_PICKER_API_KEY, appId: googleProjectNumber() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Reconnect Google Drive.', needsDrive: true }, { status: 409 });
  }
}
