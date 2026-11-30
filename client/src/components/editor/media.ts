import type { Editor } from '@tiptap/react';
import { toast } from 'sonner';
import { api, errorMessage } from '../../lib/api';
import { getWorkspaceData } from '../../lib/hooks';

export interface UploadedFile {
  url: string;
  name: string;
  size: number;
  mimeType: string;
}

/** Upload a file to the current workspace (editor images, chat attachments). */
export async function uploadFile(file: File): Promise<UploadedFile | null> {
  const ws = getWorkspaceData()?.ws.id;
  if (!ws) return null;
  try {
    return await api.upload<UploadedFile>(`/files?workspaceId=${ws}`, file);
  } catch (e) {
    toast.error(errorMessage(e));
    return null;
  }
}

export async function insertImages(editor: Editor, files: File[], pos?: number) {
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (!images.length) return false;
  const id = toast.loading(images.length > 1 ? `Uploading ${images.length} images…` : 'Uploading image…');
  for (const f of images) {
    const up = await uploadFile(f);
    if (!up) continue;
    const chain = editor.chain().focus();
    if (pos !== undefined) chain.insertContentAt(pos, { type: 'image', attrs: { src: up.url, alt: up.name } }).run();
    else chain.setImage({ src: up.url, alt: up.name }).run();
  }
  toast.dismiss(id);
  return true;
}

export function pickImage(editor: Editor) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.onchange = () => input.files && insertImages(editor, Array.from(input.files));
  input.click();
}

export function isYoutube(url: string) {
  return /^(https?:\/\/)?(www\.|m\.)?(youtube\.com\/(watch\?v=|shorts\/|embed\/)|youtu\.be\/)[\w-]{6,}/.test(url.trim());
}
