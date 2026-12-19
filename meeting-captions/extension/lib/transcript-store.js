// Transcripts in chrome.storage.local, split into chunks so that a long meeting
// does not rewrite everything on each sentence. Only the service worker writes
// utterances, one operation at a time.
const CHUNK = 50;
const chunkKey = (sessionId, n) => `transcript:${sessionId}:${n}`;
const notesKey = (sessionId) => `notes:${sessionId}`;
const get = async (key, fallback) => (await chrome.storage.local.get(key))[key] ?? fallback;

let queue = Promise.resolve();
function exclusive(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

export const listSessions = () => get("sessions", []);

export const createSession = (session) =>
  exclusive(async () => {
    const sessions = await listSessions();
    await chrome.storage.local.set({ sessions: [{ ...session, count: 0, endedAt: null }, ...sessions] });
  });

const updateSession = async (id, patch, extra = {}) => {
  const sessions = await listSessions();
  await chrome.storage.local.set({
    ...extra,
    sessions: sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  });
};

export const endSession = (id) => exclusive(() => updateSession(id, { endedAt: Date.now() }));

export const appendUtterance = (sessionId, utterance) =>
  exclusive(async () => {
    const session = (await listSessions()).find((s) => s.id === sessionId);
    if (!session) return;
    const key = chunkKey(sessionId, Math.floor(session.count / CHUNK));
    await updateSession(sessionId, { count: session.count + 1 }, { [key]: [...(await get(key, [])), utterance] });
  });

export const setTranslation = (sessionId, { id, language, text, error }) =>
  exclusive(async () => {
    const session = (await listSessions()).find((s) => s.id === sessionId);
    if (!session) return;
    // Translations arrive soon after their sentence, so look from the end.
    for (let n = Math.floor(Math.max(session.count - 1, 0) / CHUNK); n >= 0; n--) {
      const key = chunkKey(sessionId, n);
      const chunk = await get(key, []);
      const utterance = chunk.find((u) => u.id === id);
      if (!utterance) continue;
      utterance.translation = { language, text, error };
      await chrome.storage.local.set({ [key]: chunk });
      return;
    }
  });

export async function loadTranscript(session) {
  const keys = Array.from({ length: Math.ceil(session.count / CHUNK) }, (_, n) => chunkKey(session.id, n));
  const chunks = await chrome.storage.local.get(keys);
  return keys.flatMap((key) => chunks[key] ?? []);
}

export const loadNotes = (sessionId) => get(notesKey(sessionId), null);
export const saveNotes = (sessionId, notes) => chrome.storage.local.set({ [notesKey(sessionId)]: notes });

export const deleteSession = (id) =>
  exclusive(async () => {
    const sessions = await listSessions();
    const session = sessions.find((s) => s.id === id);
    if (!session) return;
    const keys = Array.from({ length: Math.ceil(session.count / CHUNK) }, (_, n) => chunkKey(id, n));
    await chrome.storage.local.set({ sessions: sessions.filter((s) => s.id !== id) });
    await chrome.storage.local.remove([...keys, notesKey(id)]);
  });
