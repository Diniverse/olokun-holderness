// Local-only annotation store. Nothing leaves the browser.
// localStorage can be unavailable (private mode, storage full, disabled):
// every access is wrapped, and we fall back to memory for the session.

const KEY = 'olokun.annotations.v0.holderness'; // separate from other Olokun sites on the same origin
let memory = [];
let persistent = true;

export function loadNotes() {
  try {
    const raw = window.localStorage.getItem(KEY);
    memory = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(memory)) memory = [];
  } catch {
    persistent = false;
    memory = [];
  }
  return memory.slice();
}

export function saveNotes(notes) {
  memory = notes.slice();
  try {
    window.localStorage.setItem(KEY, JSON.stringify(memory));
    persistent = true;
  } catch {
    persistent = false;
  }
  return persistent;
}

export const isPersistent = () => persistent;

export function newId() {
  try { return crypto.randomUUID(); } catch { return 'n-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
}

export function exportNotes(notes, site) {
  const payload = {
    format: 'olokun-annotations',
    version: 0,
    exported_at: new Date().toISOString(),
    site,
    status: 'local demo: unreviewed, not shared, not part of the observatory record',
    annotations: notes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `olokun-${site}-notes-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
