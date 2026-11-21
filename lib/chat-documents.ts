// Text files (.txt) attached to a chat message. Unlike images, audio and video they aren't uploaded:
// the browser reads the file and its contents are sent and saved with the message, so the agents
// can read them. Shared by the chat panel and the chat API.

export type MessageDocument = { name: string; text: string };

/** Most characters one text file may hold (about a 2-hour transcript). */
export const MAX_DOCUMENT_CHARS = 100_000;
/** Most characters across all the text files in one message (stays well inside Firestore's 1 MB
 *  per message and the model's context). */
export const MAX_DOCUMENTS_CHARS = 150_000;

/** Whether a picked file is a plain-text file this chat accepts. */
export const isTextFile = (file: File) => file.type === 'text/plain' || /\.txt$/i.test(file.name);

/** The attached text files as a block the agents read, each file's contents fenced off. */
export const documentLines = (documents: MessageDocument[] | undefined) =>
  documents?.length
    ? `\n\nText files the user attached:${documents.map((d) => `\n\n--- Start of "${d.name}" ---\n${d.text}\n--- End of "${d.name}" ---`).join('')}`
    : '';
