import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage, queryClient } from './api';
import { useWorkspace } from './hooks';
import type { DocSummary } from './types';

export async function createDoc(workspaceId: string, opts: { spaceId?: string; parentId?: string; title?: string } = {}) {
  try {
    const doc = await api.post<DocSummary>('/docs', { workspaceId, ...opts, title: opts.title ?? '' });
    queryClient.invalidateQueries({ queryKey: ['docs'] });
    return doc;
  } catch (e) {
    toast.error(errorMessage(e));
    return null;
  }
}

export function useDocs() {
  const wd = useWorkspace();
  return useQuery({ queryKey: ['docs', wd?.ws.id], queryFn: () => api.get<DocSummary[]>(`/docs?workspaceId=${wd!.ws.id}`), enabled: !!wd });
}
