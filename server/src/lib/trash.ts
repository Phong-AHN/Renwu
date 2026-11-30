/*
 * Trash: deleting a task, List, Folder, Space or Doc stores a snapshot for 30 days, then deletes the
 * rows. Restoring writes the snapshot back with the same ids. Expired items are purged by the web
 * process (it owns the uploads volume, so it can also remove the files).
 */
import fs from 'fs';
import path from 'path';
import { prisma, parseJSON, badRequest, notFound } from './core.js';
import { UPLOAD_DIR } from './uploads.js';
import { type AnySnap, countTasks, filesIn, snapshotDoc, snapshotFolder, snapshotList, snapshotSpace, snapshotTasks, writeSnapshot } from './snapshot.js';

export const TRASH_DAYS = 30;

async function store(workspaceId: string, snap: AnySnap, entityId: string, name: string, location: string, actorId: string) {
  return prisma.trashItem.create({
    data: { workspaceId, type: snap.kind, entityId, name: name.slice(0, 300), location, data: JSON.stringify(snap), deletedById: actorId },
  });
}

async function listPath(listId: string) {
  const l = await prisma.list.findUnique({ where: { id: listId }, select: { name: true, space: { select: { name: true } }, folder: { select: { name: true } } } });
  return l ? [l.space.name, l.folder?.name, l.name].filter(Boolean).join(' / ') : '';
}

/** Move tasks (with their subtasks) to the Trash. Ids whose ancestor is also given are folded in. */
export async function trashTasks(ids: string[], actorId: string, workspaceId: string) {
  const rows = await prisma.task.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, parentId: true, listId: true } });
  const set = new Set(rows.map((r) => r.id));
  const parentOf = new Map<string, string | null>();
  const ancestorSelected = async (id: string) => {
    let p = rows.find((r) => r.id === id)?.parentId ?? null;
    for (let i = 0; p && i < 50; i++) {
      if (set.has(p)) return true;
      if (!parentOf.has(p)) parentOf.set(p, (await prisma.task.findUnique({ where: { id: p }, select: { parentId: true } }))?.parentId ?? null);
      p = parentOf.get(p) ?? null;
    }
    return false;
  };
  const roots = [];
  for (const r of rows) if (!(await ancestorSelected(r.id))) roots.push(r);
  for (const r of roots) {
    const snap: AnySnap = { kind: 'task', data: await snapshotTasks([r.id]) };
    await store(workspaceId, snap, r.id, r.name, await listPath(r.listId), actorId);
    await prisma.task.delete({ where: { id: r.id } });
  }
  return roots.length;
}

export async function trashList(listId: string, actorId: string, workspaceId: string) {
  const snap: AnySnap = { kind: 'list', data: await snapshotList(listId) };
  const loc = (await listPath(listId)).split(' / ').slice(0, -1).join(' / ');
  await store(workspaceId, snap, listId, snap.data.list.name, loc, actorId);
  await prisma.$transaction([prisma.task.deleteMany({ where: { listId } }), prisma.list.delete({ where: { id: listId } })]);
}

export async function trashFolder(folderId: string, actorId: string, workspaceId: string) {
  const snap: AnySnap = { kind: 'folder', data: await snapshotFolder(folderId) };
  const space = await prisma.space.findUnique({ where: { id: snap.data.folder.spaceId }, select: { name: true } });
  await store(workspaceId, snap, folderId, snap.data.folder.name, space?.name ?? '', actorId);
  await prisma.$transaction([prisma.task.deleteMany({ where: { list: { folderId } } }), prisma.folder.delete({ where: { id: folderId } })]);
}

export async function trashSpace(spaceId: string, actorId: string, workspaceId: string) {
  const snap: AnySnap = { kind: 'space', data: await snapshotSpace(spaceId) };
  await store(workspaceId, snap, spaceId, snap.data.space.name, '', actorId);
  await prisma.$transaction([prisma.task.deleteMany({ where: { list: { spaceId } } }), prisma.space.delete({ where: { id: spaceId } })]);
}

export async function trashDoc(docId: string, actorId: string, workspaceId: string) {
  const snap: AnySnap = { kind: 'doc', data: await snapshotDoc(docId) };
  const parent = snap.data.doc.parentId ? await prisma.doc.findUnique({ where: { id: snap.data.doc.parentId }, select: { title: true } }) : null;
  await store(workspaceId, snap, docId, snap.data.doc.title || 'Untitled', parent?.title ?? 'Docs', actorId);
  await prisma.doc.delete({ where: { id: docId } });
}

export function trashSummary(item: { data: string }) {
  const snap = parseJSON<AnySnap | null>(item.data, null);
  return snap ? { tasks: countTasks(snap) } : { tasks: 0 };
}

/** Restore a Trash item in place. Returns the restored entity's id and where to find it. */
export async function restoreTrash(itemId: string, actorId: string) {
  const item = await prisma.trashItem.findUnique({ where: { id: itemId } });
  if (!item) throw notFound('Trash item');
  const snap = parseJSON<AnySnap | null>(item.data, null);
  if (!snap) throw badRequest('This item can no longer be restored');
  const o = { workspaceId: item.workspaceId, actorId, keepIds: true };
  let result;
  switch (snap.kind) {
    case 'task': {
      const root = snap.data.tasks[0]?.t;
      if (root && (await prisma.task.findUnique({ where: { id: root.id } }))) throw badRequest('This task already exists');
      if (root?.externalId && (await prisma.task.findFirst({ where: { workspaceId: item.workspaceId, externalId: root.externalId } })))
        throw badRequest('This task was imported again from ClickUp after it was deleted — the copy in the Trash is no longer needed.');
      result = await writeSnapshot(snap, { listId: root?.listId, parentId: root?.parentId ?? null }, o);
      break;
    }
    case 'list':
      result = await writeSnapshot(snap, { spaceId: snap.data.list.spaceId, folderId: snap.data.list.folderId }, o);
      break;
    case 'folder':
      result = await writeSnapshot(snap, { spaceId: snap.data.folder.spaceId }, o);
      break;
    case 'space':
      result = await writeSnapshot(snap, {}, o);
      break;
    case 'doc':
      result = await writeSnapshot(snap, { docParentId: snap.data.doc.parentId, spaceId: snap.data.doc.spaceId ?? undefined }, o);
      break;
  }
  await prisma.trashItem.delete({ where: { id: item.id } });
  return { type: snap.kind, id: result.id, workspaceId: item.workspaceId };
}

async function removeFiles(item: { data: string }) {
  const snap = parseJSON<AnySnap | null>(item.data, null);
  if (!snap) return;
  for (const url of filesIn(snap)) await fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(url))).catch(() => undefined);
}

export async function deleteTrashItems(where: { id?: string; workspaceId?: string }) {
  const items = await prisma.trashItem.findMany({ where, select: { id: true, data: true } });
  for (const it of items) await removeFiles(it);
  await prisma.trashItem.deleteMany({ where: { id: { in: items.map((i) => i.id) } } });
  return items.length;
}

/** Permanently delete items older than TRASH_DAYS (runs in the web process). */
export async function purgeExpiredTrash() {
  const cutoff = new Date(Date.now() - TRASH_DAYS * 24 * 3600 * 1000);
  const expired = await prisma.trashItem.findMany({ where: { deletedAt: { lt: cutoff } }, select: { id: true } });
  for (const e of expired) await deleteTrashItems({ id: e.id });
  return expired.length;
}
