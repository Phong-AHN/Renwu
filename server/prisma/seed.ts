/* Demo data: a realistic workspace with dates relative to "today". */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

// Demo dates are anchored to a wall-clock timezone, so "due today at 17:00" means the same
// thing whether the seed runs on a laptop or on a UTC server (Railway).
const TZ = process.env.SEED_TZ || 'Asia/Ho_Chi_Minh';
function tzOffsetMs(at: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
}
const OFFSET = tzOffsetMs(new Date());
const localNow = new Date(Date.now() + OFFSET); // its UTC fields equal the wall clock in TZ
/** `n` days from today at hour:minute wall-clock time in TZ. */
const day = (n: number, hour = 17, minute = 0) =>
  new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate() + n, hour, minute) - OFFSET);
const ago = (hours: number) => new Date(Date.now() - hours * 3600 * 1000);

async function main() {
  // Safety: only ever wipe data when explicitly asked (`--reset`). Without it the seed
  // runs on an empty database only, so it is safe to call on every deploy.
  const reset = process.argv.includes('--reset');
  if (process.env.SEED_DEMO === 'false' && !reset) {
    console.log('SEED_DEMO=false — skipping demo data.');
    return;
  }
  const existing = await prisma.user.count();
  if (existing > 0 && !reset) {
    console.log(`Database already has ${existing} users — skipping seed (use --reset to wipe and reseed).`);
    return;
  }
  if (reset) {
    console.log('Resetting data…');
    // Tasks first: they reference statuses with ON DELETE RESTRICT.
    await prisma.task.deleteMany();
    await prisma.workspace.deleteMany();
    await prisma.user.deleteMany();
  }

  const hash = await bcrypt.hash('password123', 10);
  const people = [
    { name: 'Minh Nguyen', email: 'demo@renwu.dev', color: '#7B68EE', title: 'Head of Operations' },
    { name: 'Linh Tran', email: 'linh@renwu.dev', color: '#FF5C93', title: 'Marketing Lead' },
    { name: 'Huy Pham', email: 'huy@renwu.dev', color: '#0AB4FF', title: 'Senior Engineer' },
    { name: 'Sarah Chen', email: 'sarah@renwu.dev', color: '#00B884', title: 'Product Designer' },
    { name: 'David Kim', email: 'david@renwu.dev', color: '#FFA12F', title: 'Backend Engineer' },
    { name: 'Mai Le', email: 'mai@renwu.dev', color: '#9B59B6', title: 'Content Strategist' },
  ];
  const users: Awaited<ReturnType<typeof prisma.user.create>>[] = [];
  for (const p of people) users.push(await prisma.user.create({ data: { ...p, passwordHash: hash } }));
  const [minh, linh, huy, sarah, david, mai] = users;

  const ws = await prisma.workspace.create({
    data: {
      name: 'AHN Media',
      color: '#7B68EE',
      prefix: 'AHN',
      members: {
        create: users.map((u, i) => ({ userId: u.id, role: i === 0 ? 'owner' : i === 1 ? 'admin' : 'member' })),
      },
    },
  });

  // A second, smaller workspace to demo the workspace switcher.
  const ws2 = await prisma.workspace.create({
    data: { name: 'Side Projects', color: '#00B884', prefix: 'SP', members: { create: [{ userId: minh.id, role: 'owner' }] } },
  });
  const sp2 = await prisma.space.create({ data: { workspaceId: ws2.id, name: 'Personal', color: '#00B884', order: 1000 } });
  await prisma.status.createMany({
    data: [
      { name: 'TO DO', color: '#87909E', type: 'open', order: 0, spaceId: sp2.id },
      { name: 'IN PROGRESS', color: '#5F55EE', type: 'active', order: 1, spaceId: sp2.id },
      { name: 'COMPLETE', color: '#008844', type: 'closed', order: 2, spaceId: sp2.id },
    ],
  });
  await prisma.list.create({ data: { spaceId: sp2.id, name: 'Ideas', order: 1000 } });
  await prisma.chatChannel.create({ data: { workspaceId: ws2.id, name: 'general' } });

  /* ----------------------------- Tags ----------------------------- */
  const tagDefs: [string, string][] = [
    ['design', '#7B68EE'],
    ['frontend', '#0AB4FF'],
    ['backend', '#00B884'],
    ['bug', '#E44C4C'],
    ['content', '#FF5C93'],
    ['social', '#FFA12F'],
    ['q4', '#9B59B6'],
    ['research', '#1ABC9C'],
  ];
  const tags: Record<string, string> = {};
  for (const [name, color] of tagDefs) tags[name] = (await prisma.tag.create({ data: { workspaceId: ws.id, name, color } })).id;

  /* ----------------------------- Spaces ----------------------------- */
  async function space(name: string, color: string, order: number, statuses: [string, string, string][], description?: string) {
    const s = await prisma.space.create({ data: { workspaceId: ws.id, name, color, order, description } });
    const created = [];
    for (const [i, [n, c, t]] of statuses.entries()) {
      created.push(await prisma.status.create({ data: { name: n, color: c, type: t, order: i, spaceId: s.id } }));
    }
    return { space: s, statuses: created };
  }

  const marketing = await space('Marketing', '#FF5C93', 1000, [
    ['TO DO', '#87909E', 'open'],
    ['IN PROGRESS', '#5F55EE', 'active'],
    ['REVIEW', '#F8AE00', 'active'],
    ['PUBLISHED', '#00B884', 'done'],
    ['CLOSED', '#008844', 'closed'],
  ], 'Campaigns, content and brand.');
  const product = await space('Product', '#0AB4FF', 2000, [
    ['TO DO', '#87909E', 'open'],
    ['IN PROGRESS', '#5F55EE', 'active'],
    ['CODE REVIEW', '#E16B16', 'active'],
    ['QA', '#F8AE00', 'active'],
    ['DONE', '#00B884', 'done'],
    ['CLOSED', '#008844', 'closed'],
  ], 'Product development, sprints and bugs.');
  const ops = await space('Operations', '#00B884', 3000, [
    ['TO DO', '#87909E', 'open'],
    ['IN PROGRESS', '#5F55EE', 'active'],
    ['COMPLETE', '#008844', 'closed'],
  ], 'Hiring, admin and finance.');

  const campaigns = await prisma.folder.create({ data: { spaceId: marketing.space.id, name: 'Campaigns', order: 1000 } });
  const sprints = await prisma.folder.create({ data: { spaceId: product.space.id, name: 'Sprints', order: 1000 } });

  const mkList = (spaceId: string, name: string, order: number, folderId?: string, color?: string, description?: string) =>
    prisma.list.create({ data: { spaceId, name, order, folderId, color, description } });

  const lLaunch = await mkList(marketing.space.id, 'Q4 Product Launch', 1000, campaigns.id, '#FF5C93', 'Everything for the v2.0 launch campaign.');
  const lSocial = await mkList(marketing.space.id, 'Social Media', 2000, campaigns.id, '#FFA12F');
  const lContent = await mkList(marketing.space.id, 'Content Calendar', 3000, undefined, '#7B68EE');
  const lSprint24 = await mkList(product.space.id, 'Sprint 24', 1000, sprints.id);
  const lSprint25 = await mkList(product.space.id, 'Sprint 25', 2000, sprints.id, '#0AB4FF', 'Current sprint — ship realtime collaboration.');
  const lBugs = await mkList(product.space.id, 'Bugs', 3000, undefined, '#E44C4C');
  const lRoadmap = await mkList(product.space.id, 'Roadmap', 4000, undefined, '#9B59B6');
  const lHiring = await mkList(ops.space.id, 'Hiring', 1000);
  const lOffice = await mkList(ops.space.id, 'Office & Admin', 2000);

  // Bugs list overrides the space statuses.
  const bugStatuses = [];
  for (const [i, [n, c, t]] of (
    [
      ['NEW', '#E44C4C', 'open'],
      ['TRIAGED', '#F8AE00', 'active'],
      ['FIXING', '#5F55EE', 'active'],
      ['FIXED', '#00B884', 'done'],
      ['WON\'T FIX', '#656F7D', 'closed'],
    ] as const
  ).entries()) {
    bugStatuses.push(await prisma.status.create({ data: { name: n, color: c, type: t, order: i, listId: lBugs.id } }));
  }

  /* ----------------------------- Custom fields ----------------------------- */
  const fChannel = await prisma.customField.create({
    data: {
      workspaceId: ws.id,
      spaceId: marketing.space.id,
      name: 'Channel',
      type: 'dropdown',
      order: 1000,
      config: JSON.stringify({
        options: [
          { id: 'fb', name: 'Facebook', color: '#1877F2' },
          { id: 'ig', name: 'Instagram', color: '#E1306C' },
          { id: 'tt', name: 'TikTok', color: '#111111' },
          { id: 'yt', name: 'YouTube', color: '#FF0000' },
          { id: 'blog', name: 'Blog', color: '#00B884' },
          { id: 'email', name: 'Email', color: '#F8AE00' },
        ],
      }),
    },
  });
  const fBudget = await prisma.customField.create({
    data: { workspaceId: ws.id, spaceId: marketing.space.id, name: 'Budget', type: 'currency', order: 2000, config: JSON.stringify({ currency: 'USD' }) },
  });
  const fPlatform = await prisma.customField.create({
    data: {
      workspaceId: ws.id,
      spaceId: product.space.id,
      name: 'Platform',
      type: 'labels',
      order: 3000,
      config: JSON.stringify({
        options: [
          { id: 'web', name: 'Web', color: '#0AB4FF' },
          { id: 'ios', name: 'iOS', color: '#656F7D' },
          { id: 'android', name: 'Android', color: '#00B884' },
          { id: 'api', name: 'API', color: '#9B59B6' },
        ],
      }),
    },
  });
  const fEffort = await prisma.customField.create({
    data: { workspaceId: ws.id, spaceId: product.space.id, name: 'Effort', type: 'rating', order: 4000, config: JSON.stringify({ max: 5 }) },
  });

  /* ----------------------------- Tasks ----------------------------- */
  let seq = 0;
  type T = {
    n: string;
    s: string;
    p?: number | null;
    a?: string[];
    due?: number | null;
    start?: number | null;
    tags?: string[];
    est?: number;
    pts?: number;
    desc?: string;
    subs?: [string, string, string[]?][];
    check?: [string, [string, boolean][]];
    fields?: Record<string, unknown>;
    created?: number;
  };
  type St = { id: string; name: string; type: string; color: string };
  const statusByName = (_list: { id: string }, set: St[], name: string) =>
    set.find((s) => s.name === name) ?? set[0];
  const created: Record<string, string> = {};

  async function addTasks(list: { id: string }, statusSet: St[], items: T[]) {
    let order = 1000;
    for (const t of items) {
      const st = statusByName(list, statusSet, t.s);
      const done = st.type === 'done' || st.type === 'closed';
      const createdAt = ago((t.created ?? 72 + Math.random() * 200) as number);
      const task = await prisma.task.create({
        data: {
          seq: ++seq,
          workspaceId: ws.id,
          listId: list.id,
          name: t.n,
          description: t.desc ?? '',
          statusId: st.id,
          priority: t.p ?? null,
          dueDate: t.due === undefined || t.due === null ? null : day(t.due),
          startDate: t.start === undefined || t.start === null ? null : day(t.start, 9),
          timeEstimate: t.est ?? null,
          points: t.pts ?? null,
          order: (order += 1000),
          creatorId: (t.a?.[0] ? users.find((u) => u.id === t.a![0]) : minh)!.id,
          createdAt,
          closedAt: done ? ago(Math.random() * 120) : null,
          assignees: t.a ? { create: t.a.map((userId) => ({ userId })) } : undefined,
          watchers: { create: [...new Set([minh.id, ...(t.a ?? [])])].map((userId) => ({ userId })) },
          tags: t.tags ? { create: t.tags.map((x) => ({ tagId: tags[x] })) } : undefined,
          fieldValues: t.fields
            ? { create: Object.entries(t.fields).map(([fieldId, v]) => ({ fieldId, value: JSON.stringify(v) })) }
            : undefined,
        },
      });
      created[t.n] = task.id;
      await prisma.activity.create({ data: { taskId: task.id, userId: task.creatorId, type: 'created', createdAt } });
      if (st.type !== 'open') {
        await prisma.activity.create({
          data: {
            taskId: task.id,
            userId: t.a?.[0] ?? minh.id,
            type: 'status',
            data: JSON.stringify({ from: { name: statusSet[0].name, color: statusSet[0].color }, to: { name: st.name, color: st.color } }),
            createdAt: new Date(createdAt.getTime() + 3600 * 1000 * 5),
          },
        });
      }
      let sOrder = 0;
      for (const [sn, ss, sa] of t.subs ?? []) {
        const sst = statusByName(list, statusSet, ss);
        const sub = await prisma.task.create({
          data: {
            seq: ++seq,
            workspaceId: ws.id,
            listId: list.id,
            parentId: task.id,
            name: sn,
            statusId: sst.id,
            order: (sOrder += 1000),
            creatorId: task.creatorId,
            closedAt: sst.type === 'done' || sst.type === 'closed' ? ago(10) : null,
            assignees: sa ? { create: sa.map((userId) => ({ userId })) } : undefined,
            dueDate: t.due !== undefined && t.due !== null ? day(t.due - 1) : null,
          },
        });
        await prisma.activity.create({ data: { taskId: sub.id, userId: task.creatorId, type: 'created', createdAt } });
        await prisma.activity.create({ data: { taskId: task.id, userId: task.creatorId, type: 'subtask_added', data: JSON.stringify({ name: sn }), createdAt } });
      }
      if (t.check) {
        await prisma.checklist.create({
          data: {
            taskId: task.id,
            name: t.check[0],
            order: 1000,
            items: { create: t.check[1].map(([name, resolved], i) => ({ name, resolved, order: i * 1000 })) },
          },
        });
      }
    }
  }

  const mS = marketing.statuses;
  await addTasks(lLaunch, mS, [
    {
      n: 'Finalize launch messaging & positioning',
      s: 'REVIEW',
      p: 1,
      a: [linh.id, minh.id],
      due: 1,
      start: -5,
      tags: ['q4', 'content'],
      est: 480,
      desc: '<h2>Goal</h2><p>Lock the core narrative for <strong>Renwu v2.0</strong> before the creative sprint starts.</p><ul><li><p>Primary message: <em>one app to replace them all</em></p></li><li><p>Three proof points with customer quotes</p></li><li><p>Competitive positioning vs. legacy tools</p></li></ul><blockquote><p>Keep it short enough to fit on a billboard.</p></blockquote>',
      subs: [
        ['Draft messaging doc', 'PUBLISHED', [linh.id]],
        ['Stakeholder review', 'IN PROGRESS', [minh.id]],
        ['Final sign-off', 'TO DO', [minh.id]],
      ],
      check: ['Launch checklist', [['Positioning statement', true], ['Tagline options', true], ['Customer quotes approved', false], ['Legal review', false]]],
      fields: { [fBudget.id]: 12000, [fChannel.id]: 'blog' },
    },
    {
      n: 'Launch video storyboard',
      s: 'IN PROGRESS',
      p: 2,
      a: [sarah.id],
      due: 4,
      start: -2,
      tags: ['design', 'q4'],
      est: 960,
      fields: { [fChannel.id]: 'yt', [fBudget.id]: 25000 },
      subs: [
        ['Script v1', 'PUBLISHED', [mai.id]],
        ['Storyboard frames', 'IN PROGRESS', [sarah.id]],
      ],
    },
    { n: 'Press kit & media list', s: 'TO DO', p: 3, a: [mai.id], due: 7, start: 3, tags: ['content'], est: 240 },
    { n: 'Landing page copy', s: 'IN PROGRESS', p: 2, a: [mai.id, linh.id], due: 2, start: -1, tags: ['content', 'q4'], est: 300, fields: { [fChannel.id]: 'blog' } },
    { n: 'Paid ads plan (Meta + Google)', s: 'TO DO', p: 2, a: [linh.id], due: 9, start: 5, tags: ['q4'], fields: { [fBudget.id]: 40000, [fChannel.id]: 'fb' } },
    { n: 'Influencer outreach shortlist', s: 'TO DO', p: 4, a: [mai.id], due: 12, tags: ['social'] },
    { n: 'Launch event venue booking', s: 'PUBLISHED', p: 3, a: [minh.id], due: -3, tags: ['q4'], fields: { [fBudget.id]: 8000 } },
    { n: 'Customer case study: Lotus Retail', s: 'REVIEW', p: 3, a: [mai.id], due: -1, tags: ['content'], est: 360 },
  ]);
  await addTasks(lSocial, mS, [
    { n: 'November content batch (12 posts)', s: 'IN PROGRESS', p: 2, a: [mai.id], due: 0, start: -6, tags: ['social', 'content'], fields: { [fChannel.id]: 'ig' }, check: ['Posts', [['Carousel: 5 tips', true], ['Reel: behind the scenes', true], ['Quote cards', false], ['Product teaser', false]]] },
    { n: 'TikTok series: "A day at AHN"', s: 'TO DO', p: 3, a: [linh.id, mai.id], due: 5, tags: ['social'], fields: { [fChannel.id]: 'tt' } },
    { n: 'Community Q&A livestream', s: 'TO DO', p: 3, a: [linh.id], due: 10, tags: ['social'], fields: { [fChannel.id]: 'yt' } },
    { n: 'Monthly social analytics report', s: 'TO DO', p: 4, a: [linh.id], due: -2, tags: ['research'] },
    { n: 'Refresh profile banners', s: 'PUBLISHED', p: 4, a: [sarah.id], due: -6, tags: ['design', 'social'] },
  ]);
  await addTasks(lContent, mS, [
    { n: 'Blog: 10 productivity habits of remote teams', s: 'REVIEW', p: 3, a: [mai.id], due: 0, tags: ['content'], fields: { [fChannel.id]: 'blog' } },
    { n: 'Newsletter #48', s: 'TO DO', p: 3, a: [mai.id], due: 3, tags: ['content'], fields: { [fChannel.id]: 'email' } },
    { n: 'SEO audit of top 20 pages', s: 'IN PROGRESS', p: 2, a: [linh.id], due: 6, start: 0, tags: ['research'] },
    { n: 'Guest post pitch list', s: 'TO DO', p: null, a: [], due: null },
    { n: 'Webinar recap article', s: 'PUBLISHED', p: 4, a: [mai.id], due: -8, tags: ['content'] },
  ]);

  const pS = product.statuses;
  await addTasks(lSprint24, pS, [
    { n: 'Notification center v1', s: 'DONE', p: 2, a: [huy.id], due: -10, start: -20, tags: ['frontend'], pts: 5, fields: { [fPlatform.id]: ['web'], [fEffort.id]: 3 } },
    { n: 'Rate limiting on public API', s: 'DONE', p: 1, a: [david.id], due: -12, start: -18, tags: ['backend'], pts: 3, fields: { [fPlatform.id]: ['api'] } },
    { n: 'Onboarding checklist redesign', s: 'CLOSED', p: 3, a: [sarah.id], due: -14, tags: ['design'], pts: 3 },
    { n: 'Migrate file storage to S3', s: 'DONE', p: 2, a: [david.id], due: -9, start: -16, tags: ['backend'], pts: 8, fields: { [fEffort.id]: 4 } },
  ]);
  await addTasks(lSprint25, pS, [
    {
      n: 'Realtime sync for task updates',
      s: 'IN PROGRESS',
      p: 1,
      a: [huy.id, david.id],
      due: 3,
      start: -4,
      tags: ['backend', 'frontend'],
      est: 1440,
      pts: 8,
      desc: '<p>Broadcast task changes over WebSockets so every open view updates instantly.</p><h3>Acceptance criteria</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Socket rooms per workspace</p></li><li data-type="taskItem" data-checked="true"><p>Invalidate queries on change</p></li><li data-type="taskItem" data-checked="false"><p>Presence indicators in task view</p></li></ul><pre><code>io.to(`ws:${id}`).emit("invalidate", { keys })</code></pre>',
      subs: [
        ['Socket server + auth', 'DONE', [david.id]],
        ['Client cache invalidation', 'CODE REVIEW', [huy.id]],
        ['Presence avatars', 'TO DO', [huy.id]],
      ],
      fields: { [fPlatform.id]: ['web', 'api'], [fEffort.id]: 5 },
    },
    { n: 'Gantt view drag-to-reschedule', s: 'CODE REVIEW', p: 2, a: [huy.id], due: 1, start: -6, tags: ['frontend'], pts: 5, fields: { [fPlatform.id]: ['web'], [fEffort.id]: 4 } },
    { n: 'Custom fields: currency & rating', s: 'QA', p: 3, a: [sarah.id, huy.id], due: 0, start: -3, tags: ['frontend', 'design'], pts: 3, fields: { [fPlatform.id]: ['web'] } },
    { n: 'iOS: offline mode for task list', s: 'TO DO', p: 2, a: [david.id], due: 8, start: 4, tags: ['frontend'], pts: 8, fields: { [fPlatform.id]: ['ios'], [fEffort.id]: 5 } },
    { n: 'Dashboard widget: time tracked', s: 'TO DO', p: 3, a: [huy.id], due: 6, start: 2, tags: ['frontend'], pts: 3 },
    { n: 'Audit log export (CSV)', s: 'IN PROGRESS', p: 3, a: [david.id], due: 5, start: -1, tags: ['backend'], pts: 3, fields: { [fPlatform.id]: ['api'] } },
    { n: 'Design QA for new task modal', s: 'TO DO', p: 2, a: [sarah.id], due: 2, start: 1, tags: ['design'], pts: 2, check: ['QA pass', [['Spacing & typography', true], ['Dark mode', false], ['Keyboard navigation', false]]] },
    { n: 'Performance: virtualize long lists', s: 'TO DO', p: 4, a: [huy.id], due: 11, tags: ['frontend'], pts: 5 },
    { n: 'Sprint 25 retro', s: 'TO DO', p: null, a: [minh.id], due: 13 },
  ]);
  await addTasks(lBugs, bugStatuses, [
    { n: 'Board columns jump when dragging fast', s: 'FIXING', p: 1, a: [huy.id], due: 0, tags: ['bug', 'frontend'], fields: { [fPlatform.id]: ['web'] } },
    { n: 'Due date shows wrong timezone in emails', s: 'TRIAGED', p: 2, a: [david.id], due: 2, tags: ['bug', 'backend'] },
    { n: 'Android: crash when attaching large photo', s: 'NEW', p: 1, a: [], due: 1, tags: ['bug'], fields: { [fPlatform.id]: ['android'] } },
    { n: 'Search ignores archived lists filter', s: 'NEW', p: 3, a: [], tags: ['bug'] },
    { n: 'Comment reactions not saved on Safari', s: 'FIXED', p: 3, a: [huy.id], due: -4, tags: ['bug', 'frontend'] },
    { n: 'Export PDF cuts long tables', s: "WON'T FIX", p: 4, a: [david.id], tags: ['bug'] },
  ]);
  await addTasks(lRoadmap, pS, [
    { n: 'AI task summaries', s: 'TO DO', p: 2, a: [minh.id], start: 14, due: 45, tags: ['research'] },
    { n: 'Public API v2', s: 'IN PROGRESS', p: 2, a: [david.id], start: -10, due: 30, tags: ['backend'], fields: { [fPlatform.id]: ['api'] } },
    { n: 'Whiteboards (beta)', s: 'TO DO', p: 3, a: [sarah.id], start: 30, due: 75, tags: ['design'] },
    { n: 'Android app redesign', s: 'TO DO', p: 3, a: [sarah.id, huy.id], start: 20, due: 60, fields: { [fPlatform.id]: ['android'] } },
  ]);

  const oS = ops.statuses;
  await addTasks(lHiring, oS, [
    { n: 'Hire Senior Frontend Engineer', s: 'IN PROGRESS', p: 1, a: [minh.id, huy.id], due: 14, start: -14, check: ['Pipeline', [['JD published', true], ['Screen 20 candidates', true], ['Technical interviews', false], ['Offer', false]]] },
    { n: 'Hire Content Marketer', s: 'TO DO', p: 2, a: [linh.id], due: 21 },
    { n: 'Update interview scorecards', s: 'COMPLETE', p: 4, a: [minh.id], due: -5 },
  ]);
  await addTasks(lOffice, oS, [
    { n: 'Renew office lease', s: 'IN PROGRESS', p: 2, a: [minh.id], due: 4, est: 120 },
    { n: 'Order new laptops for Q1 hires', s: 'TO DO', p: 3, a: [minh.id], due: 10 },
    { n: 'Team offsite planning — Da Nang', s: 'TO DO', p: 3, a: [minh.id, linh.id], due: 20, start: 18, tags: ['q4'] },
    { n: 'Submit quarterly tax filing', s: 'TO DO', p: 1, a: [minh.id], due: -1 },
    { n: 'Update employee handbook', s: 'COMPLETE', p: 4, a: [minh.id], due: -9 },
  ]);

  // Dependencies
  await prisma.taskDependency.create({
    data: { taskId: created['Launch video storyboard'], dependsOnId: created['Finalize launch messaging & positioning'] },
  });
  await prisma.taskDependency.create({
    data: { taskId: created['Dashboard widget: time tracked'], dependsOnId: created['Realtime sync for task updates'] },
  });
  await prisma.taskDependency.create({
    data: { taskId: created['Landing page copy'], dependsOnId: created['Finalize launch messaging & positioning'], type: 'linked' },
  });

  await prisma.workspace.update({ where: { id: ws.id }, data: { taskSeq: seq } });

  /* ----------------------------- Comments ----------------------------- */
  const comment = (taskId: string, userId: string, body: string, hoursAgo: number, reactions = {}) =>
    prisma.comment.create({ data: { taskId, userId, body, createdAt: ago(hoursAgo), updatedAt: ago(hoursAgo), reactions: JSON.stringify(reactions) } });
  const mention = (u: { id: string; name: string }) =>
    `<span data-type="mention" class="mention" data-id="${u.id}" data-label="${u.name}">@${u.name}</span>`;

  await comment(created['Finalize launch messaging & positioning'], linh.id, `<p>First draft is in the doc. ${mention(minh)} can you review the positioning section today?</p>`, 20, { '👍': [minh.id] });
  await comment(created['Finalize launch messaging & positioning'], minh.id, '<p>Looks strong. Let\'s tighten the tagline — 6 words max.</p>', 18);
  await comment(created['Finalize launch messaging & positioning'], sarah.id, '<p>I can mock up the hero with the top 3 tagline options 🎨</p>', 6, { '🎉': [linh.id, minh.id] });
  await comment(created['Realtime sync for task updates'], david.id, `<p>Socket auth is merged. ${mention(huy)} client side is all yours.</p>`, 30);
  await comment(created['Realtime sync for task updates'], huy.id, '<p>Invalidation works, opened PR #412 for review.</p>', 4, { '🚀': [david.id, minh.id] });
  await comment(created['Board columns jump when dragging fast'], sarah.id, '<p>Repro: drag a card quickly across 3 columns in Chrome. Video attached in Slack.</p>', 9);
  await comment(created['Submit quarterly tax filing'], linh.id, `<p>${mention(minh)} reminder: accountant needs the receipts by tomorrow.</p>`, 3);

  /* ----------------------------- Time entries ----------------------------- */
  const weekday = (localNow.getUTCDay() + 6) % 7; // Monday = 0, in TZ
  const timeTasks = [
    [created['Realtime sync for task updates'], huy.id],
    [created['Realtime sync for task updates'], david.id],
    [created['Gantt view drag-to-reschedule'], huy.id],
    [created['Finalize launch messaging & positioning'], linh.id],
    [created['Landing page copy'], mai.id],
    [created['Launch video storyboard'], sarah.id],
    [created['Renew office lease'], minh.id],
    [created['Hire Senior Frontend Engineer'], minh.id],
    [created['Finalize launch messaging & positioning'], minh.id],
  ];
  for (let d = 0; d < 7; d++) {
    const offset = d - weekday;
    if (offset > 0) break;
    for (const [taskId, userId] of timeTasks) {
      if (Math.random() < 0.35) continue;
      const startedAt = day(offset, 9 + Math.floor(Math.random() * 6), Math.floor(Math.random() * 4) * 15);
      const duration = (30 + Math.floor(Math.random() * 7) * 15) * 60;
      await prisma.timeEntry.create({
        data: { taskId, userId, startedAt, endedAt: new Date(startedAt.getTime() + duration * 1000), duration },
      });
    }
  }

  /* ----------------------------- Views ----------------------------- */
  const baseConfig = { groupBy: 'status', subtasks: 'collapsed', showClosed: false, columns: ['assignees', 'dueDate', 'priority'], filters: [], filterMatch: 'all', sort: null };
  async function views(parentType: string, parentId: string, list: [string, string, Record<string, unknown>?][]) {
    for (const [i, [name, type, cfg]] of list.entries()) {
      await prisma.view.create({
        data: { workspaceId: ws.id, parentType, parentId, name, type, order: i * 1000, config: JSON.stringify({ ...baseConfig, ...(cfg ?? {}) }) },
      });
    }
  }
  await views('list', lSprint25.id, [
    ['List', 'list', { columns: ['assignees', 'dueDate', 'priority', 'tags', `cf:${fPlatform.id}`] }],
    ['Board', 'board'],
    ['Gantt', 'gantt'],
    ['Calendar', 'calendar'],
    ['Table', 'table', { columns: ['assignees', 'status', 'dueDate', 'startDate', 'priority', 'tags', 'points', `cf:${fPlatform.id}`, `cf:${fEffort.id}`] }],
    ['Workload', 'workload'],
  ]);
  await views('list', lLaunch.id, [
    ['List', 'list', { columns: ['assignees', 'dueDate', 'priority', `cf:${fChannel.id}`, `cf:${fBudget.id}`] }],
    ['Board', 'board'],
    ['Calendar', 'calendar'],
    ['Gantt', 'gantt'],
  ]);
  await views('space', marketing.space.id, [
    ['List', 'list', { columns: ['assignees', 'dueDate', 'priority', 'list'] }],
    ['Board', 'board'],
    ['Calendar', 'calendar'],
    ['Table', 'table', { columns: ['assignees', 'status', 'dueDate', 'priority', 'tags', 'list', `cf:${fChannel.id}`, `cf:${fBudget.id}`] }],
  ]);

  /* ----------------------------- Docs ----------------------------- */
  const handbook = await prisma.doc.create({
    data: {
      workspaceId: ws.id,
      title: 'Team Handbook',
      icon: '📘',
      creatorId: minh.id,
      order: 1000,
      content:
        '<h1>Welcome to AHN Media 👋</h1><p>This handbook explains how we work, communicate and ship. Read it in your first week.</p><h2>Our values</h2><ol><li><p><strong>Default to transparency</strong> — write things down.</p></li><li><p><strong>Bias for action</strong> — small steps, shipped often.</p></li><li><p><strong>Care deeply</strong> — about our users and each other.</p></li></ol><h2>How we use Renwu</h2><ul><li><p>Every piece of work lives in a <strong>task</strong> inside a List.</p></li><li><p>Use <code>@mentions</code> in comments instead of DMs for task discussions.</p></li><li><p>Keep statuses up to date — the Board view is our daily standup.</p></li></ul><blockquote><p>If it\'s not in Renwu, it doesn\'t exist.</p></blockquote>',
    },
  });
  await prisma.doc.create({
    data: {
      workspaceId: ws.id,
      parentId: handbook.id,
      title: 'Onboarding checklist',
      icon: '✅',
      creatorId: minh.id,
      order: 1000,
      content:
        '<h2>Week 1</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Get laptop and accounts</p></li><li data-type="taskItem" data-checked="false"><p>Read the Team Handbook</p></li><li data-type="taskItem" data-checked="false"><p>Shadow a sprint planning</p></li></ul><h2>Week 2</h2><p>Ship your first task end-to-end 🚀</p>',
    },
  });
  await prisma.doc.create({
    data: {
      workspaceId: ws.id,
      parentId: handbook.id,
      title: 'Tools we use',
      icon: '🧰',
      creatorId: huy.id,
      order: 2000,
      content: '<p>Renwu for work management, Figma for design, GitHub for code, Google Workspace for docs and email.</p>',
    },
  });
  await prisma.doc.create({
    data: {
      workspaceId: ws.id,
      spaceId: marketing.space.id,
      title: 'Q4 Launch Plan',
      icon: '🚀',
      creatorId: linh.id,
      order: 2000,
      content:
        '<h1>Q4 Launch Plan</h1><p><strong>Launch date:</strong> two weeks from today.</p><h2>Objectives</h2><ul><li><p>5,000 sign-ups in launch week</p></li><li><p>20 press mentions</p></li><li><p>Grow social following by 15%</p></li></ul><h2>Timeline</h2><ol><li><p>Messaging locked</p></li><li><p>Creative production</p></li><li><p>Pre-launch teasers</p></li><li><p>Launch day 🎉</p></li></ol>',
    },
  });
  await prisma.doc.create({
    data: {
      workspaceId: ws.id,
      spaceId: marketing.space.id,
      title: 'Brand Guidelines',
      icon: '🎨',
      creatorId: sarah.id,
      order: 3000,
      content: '<h1>Brand Guidelines</h1><h2>Colors</h2><p>Primary purple <code>#7B68EE</code>, accent pink <code>#FF5C93</code>.</p><h2>Voice</h2><p>Friendly, confident, never jargon-heavy.</p>',
    },
  });
  await prisma.doc.create({
    data: {
      workspaceId: ws.id,
      spaceId: product.space.id,
      title: 'RFC: Realtime collaboration',
      icon: '⚡',
      creatorId: david.id,
      order: 4000,
      content:
        '<h1>RFC: Realtime collaboration</h1><h2>Problem</h2><p>Users see stale data until they refresh.</p><h2>Proposal</h2><p>Use WebSocket rooms per workspace and broadcast query-key invalidations.</p><pre><code>socket.on("invalidate", ({ keys }) =&gt; keys.forEach(k =&gt; qc.invalidateQueries({ queryKey: k })))</code></pre><h2>Open questions</h2><ul><li><p>Presence in docs?</p></li><li><p>Conflict resolution for descriptions?</p></li></ul>',
    },
  });

  /* ----------------------------- Dashboard ----------------------------- */
  const dash = await prisma.dashboard.create({ data: { workspaceId: ws.id, name: 'Team Overview', creatorId: minh.id } });
  const widgets: [string, string, number, Record<string, unknown>][] = [
    ['stat', 'Total tasks', 3, { metric: 'total' }],
    ['stat', 'In progress', 3, { metric: 'active' }],
    ['stat', 'Completed', 3, { metric: 'done' }],
    ['stat', 'Overdue', 3, { metric: 'overdue' }],
    ['status_pie', 'Tasks by status', 4, {}],
    ['assignee_bar', 'Workload by assignee', 8, {}],
    ['completed_line', 'Completed over the last 14 days', 8, {}],
    ['priority_bar', 'Open tasks by priority', 4, {}],
    ['task_list', 'Overdue tasks', 6, { filter: 'overdue' }],
    ['time_bar', 'Time tracked this week', 6, {}],
    ['notes', 'Notes', 12, { text: 'Weekly sync every Monday 10:00. Ship the v2.0 launch by end of sprint 25! 🚀' }],
  ];
  for (const [i, [type, title, size, config]] of widgets.entries()) {
    await prisma.widget.create({ data: { dashboardId: dash.id, type, title, size, config: JSON.stringify(config), order: i * 1000 } });
  }
  const dash2 = await prisma.dashboard.create({ data: { workspaceId: ws.id, name: 'Product Sprint Health', creatorId: huy.id } });
  for (const [i, [type, title, size, config]] of (
    [
      ['stat', 'Open bugs', 4, { metric: 'open', spaceId: product.space.id }],
      ['stat', 'Done this sprint', 4, { metric: 'done', listId: lSprint25.id }],
      ['stat', 'Overdue', 4, { metric: 'overdue', spaceId: product.space.id }],
      ['status_pie', 'Sprint 25 status', 6, { listId: lSprint25.id }],
      ['assignee_bar', 'Sprint 25 workload', 6, { listId: lSprint25.id }],
    ] as [string, string, number, Record<string, unknown>][]
  ).entries()) {
    await prisma.widget.create({ data: { dashboardId: dash2.id, type, title, size, config: JSON.stringify(config), order: i * 1000 } });
  }

  /* ----------------------------- Goals ----------------------------- */
  const g1 = await prisma.goal.create({
    data: { workspaceId: ws.id, name: 'Reach 50K social followers', description: 'Across Instagram, TikTok and YouTube.', color: '#FF5C93', folder: 'Q4 2026', dueDate: day(35), ownerId: linh.id },
  });
  await prisma.goalTarget.createMany({
    data: [
      { goalId: g1.id, name: 'Total followers', type: 'number', startValue: 32000, targetValue: 50000, currentValue: 41200, unit: 'followers', order: 1 },
      { goalId: g1.id, name: 'Publish 60 posts', type: 'number', startValue: 0, targetValue: 60, currentValue: 38, unit: 'posts', order: 2 },
    ],
  });
  const g2 = await prisma.goal.create({
    data: { workspaceId: ws.id, name: 'Ship Renwu v2.0', description: 'Realtime collaboration, new task view, Gantt.', color: '#0AB4FF', folder: 'Q4 2026', dueDate: day(14), ownerId: huy.id },
  });
  await prisma.goalTarget.createMany({
    data: [
      { goalId: g2.id, name: 'Sprint 25 tasks done', type: 'task', listId: lSprint25.id, order: 1 },
      { goalId: g2.id, name: 'Sprint 24 tasks done', type: 'task', listId: lSprint24.id, order: 2 },
      { goalId: g2.id, name: 'Release notes published', type: 'boolean', targetValue: 1, currentValue: 0, order: 3 },
    ],
  });
  const g3 = await prisma.goal.create({
    data: { workspaceId: ws.id, name: 'Q4 revenue target', description: 'New + expansion revenue.', color: '#00B884', folder: 'Q4 2026', dueDate: day(40), ownerId: minh.id },
  });
  await prisma.goalTarget.create({
    data: { goalId: g3.id, name: 'Booked revenue', type: 'currency', startValue: 0, targetValue: 250000, currentValue: 162500, unit: 'USD', order: 1 },
  });
  const g4 = await prisma.goal.create({
    data: { workspaceId: ws.id, name: 'Grow the team to 12', color: '#FFA12F', folder: 'Company', dueDate: day(90), ownerId: minh.id },
  });
  await prisma.goalTarget.create({
    data: { goalId: g4.id, name: 'Hiring pipeline', type: 'task', listId: lHiring.id, order: 1 },
  });

  /* ----------------------------- Chat ----------------------------- */
  const general = await prisma.chatChannel.create({ data: { workspaceId: ws.id, name: 'general', description: 'Company-wide announcements and chatter' } });
  const mChan = await prisma.chatChannel.create({ data: { workspaceId: ws.id, name: 'marketing', description: 'Campaigns, content and launch prep' } });
  const pChan = await prisma.chatChannel.create({ data: { workspaceId: ws.id, name: 'product', description: 'Sprints, releases and bugs' } });
  const msgs: [string, string, string, number][] = [
    [general.id, minh.id, '<p>Good morning team ☀️ Reminder: weekly sync at 10:00.</p>', 26],
    [general.id, linh.id, '<p>Launch messaging is in review — feedback welcome!</p>', 25],
    [general.id, sarah.id, '<p>New office plants arrived 🌿</p>', 5],
    [mChan.id, linh.id, '<p>November batch is 50% done. Need 2 more reels.</p>', 30],
    [mChan.id, mai.id, `<p>On it! ${mention(sarah)} can you share the brand templates?</p>`, 29],
    [mChan.id, sarah.id, '<p>Shared in the Brand Guidelines doc 👍</p>', 28],
    [pChan.id, david.id, '<p>Deploying the socket server to staging now.</p>', 8],
    [pChan.id, huy.id, '<p>Gantt drag-to-reschedule is in code review 🎉</p>', 3],
    [pChan.id, minh.id, '<p>Great progress. Let\'s demo on Friday.</p>', 2],
  ];
  for (const [channelId, userId, body, h] of msgs) {
    await prisma.chatMessage.create({ data: { channelId, userId, body, createdAt: ago(h), updatedAt: ago(h) } });
  }

  /* ----------------------------- Notifications ----------------------------- */
  const notes: [string, string, string, string, number, boolean][] = [
    [linh.id, created['Finalize launch messaging & positioning'], 'mention', 'mentioned you: "First draft is in the doc. @Minh Nguyen can you review the positioning section today?"', 20, false],
    [sarah.id, created['Finalize launch messaging & positioning'], 'comment', 'commented: "I can mock up the hero with the top 3 tagline options 🎨"', 6, false],
    [linh.id, created['Submit quarterly tax filing'], 'mention', 'mentioned you: "@Minh Nguyen reminder: accountant needs the receipts by tomorrow."', 3, false],
    [huy.id, created['Realtime sync for task updates'], 'comment', 'commented: "Invalidation works, opened PR #412 for review."', 4, false],
    [huy.id, created['Hire Senior Frontend Engineer'], 'status', 'changed status from TO DO to IN PROGRESS', 50, true],
    [linh.id, created['Team offsite planning — Da Nang'], 'assigned', 'assigned this task to you', 70, true],
    [david.id, created['Sprint 25 retro'], 'assigned', 'assigned this task to you', 90, true],
  ];
  for (const [actorId, taskId, type, text, h, read] of notes) {
    await prisma.notification.create({
      data: { userId: minh.id, workspaceId: ws.id, actorId, taskId, type, text, read, createdAt: ago(h) },
    });
  }

  /* ----------------------------- Favorites ----------------------------- */
  await prisma.favorite.createMany({
    data: [
      { userId: minh.id, workspaceId: ws.id, type: 'list', entityId: lSprint25.id, order: 1 },
      { userId: minh.id, workspaceId: ws.id, type: 'dashboard', entityId: dash.id, order: 2 },
      { userId: minh.id, workspaceId: ws.id, type: 'doc', entityId: handbook.id, order: 3 },
    ],
  });

  console.log(`Seeded ${seq} tasks in "${ws.name}".`);
  console.log('Login: demo@renwu.dev / password123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
