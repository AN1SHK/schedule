// Copies the "one thing" you type in the schedule into Todoist: one task per day, due that day, priority 1.
// Runs from the "One thing to Todoist" workflow. Your Todoist API token comes from the repo secret
// TODOIST_API_TOKEN and is never put in the page.
const TOKEN = process.env.TODOIST_API_TOKEN;
const DB = (process.env.FIREBASE_DB || '').replace(/\/$/, '');
const API = (process.env.TODOIST_API || 'https://api.todoist.com/api/v1').replace(/\/$/, '');

if (!TOKEN) { // not set up yet: skip quietly instead of failing every 10 minutes
  console.log('No TODOIST_API_TOKEN secret yet, so nothing to copy.');
  process.exit(0);
}

// A day in Toronto as YYYY-MM-DD (the same keys the schedule uses)
const dayKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = dayKey(new Date());
const lastDay = dayKey(new Date(Date.now() + 8 * 864e5)); // only today and the next week reach Todoist

const firebase = async (path, init) => {
  const res = await fetch(`${DB}/${path}.json`, init);
  if (!res.ok) throw new Error(`Firebase answered ${res.status} for ${path}`);
  return res.json();
};
const todoist = async (path, init = {}) => {
  const res = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Todoist answered ${res.status} for ${path}: ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
};

const wanted = (await firebase('onething')) || {};       // { day: 'the one thing' }, typed in the schedule
const copied = (await firebase('onething_todoist')) || {}; // { day: { id, text } }, what this script already made
const saved = {};
let created = 0, updated = 0, failed = 0;

for (const [day, raw] of Object.entries(wanted)) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < today || day > lastDay) continue;
  const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) continue;
  const prev = copied[day];
  if (prev && prev.id && prev.text === text) continue; // already in Todoist, unchanged
  try {
    if (prev && prev.id) {
      try { // you changed it in the schedule: change the same Todoist task
        await todoist(`/tasks/${encodeURIComponent(prev.id)}`, { method: 'POST', body: JSON.stringify({ content: text }) });
        saved[day] = { id: prev.id, text };
        updated++;
        continue;
      } catch (e) {
        if (e.status !== 404) throw e; // 404: the task was deleted in Todoist, so make a new one
      }
    }
    const task = await todoist('/tasks', {
      method: 'POST',
      body: JSON.stringify({ content: text, due_date: day, priority: 4, description: 'One thing, from your schedule' }) // priority 4 = p1 (red)
    });
    saved[day] = { id: String(task.id), text };
    created++;
  } catch (e) {
    failed++;
    console.error(`${day}: ${e.message}`);
  }
}

if (Object.keys(saved).length) {
  await firebase('onething_todoist', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(saved) });
}
console.log(`One thing: ${created} added to Todoist, ${updated} updated` + (failed ? `, ${failed} failed` : ''));
if (failed) process.exit(1);
