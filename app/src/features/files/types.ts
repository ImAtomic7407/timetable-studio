/**
 * The shapes the server speaks for files on posts (backend/src/services/uploads.ts): a file is first
 * uploaded on its own, then named by id when the post is made, so a post is never half-made.
 */

/** A file as it is on a post. */
export type FileOut = {
  id: string; name: string; kind: string; mimeType: string; sizeBytes: number; caption: string; hasPreview: boolean;
};
/** A file just uploaded, not on any post yet. */
export type UploadOut = Omit<FileOut, "caption">;
/** How a post names its files: `uploadId` = new, `fileId` = already on this post; `name` renames one already on it. */
export type FileRef = { uploadId?: string; fileId?: string; caption?: string; name?: string };
