// What is kept for every song. A project names its takes; the audio of a take is stored once and never changed.
// The previous revision of a project is kept beside the current one.
import { storeIn, takes as oldTakes } from './store.js';

const projects = storeIn('autotune-projects', 'projects');
export const takeStore = storeIn('autotune-recordings', 'takes');
export const chunkStore = storeIn('autotune-chunks', 'chunks'); // a recording that is not finished yet
export const VERSION = 2;

export const newProject = id => ({ id, version: VERSION, takes: [], comp: {}, notes: [], lyrics: [], lyricsOffset: 0, scores: [], settings: {}, migrated: false });

/** Loads a project, and brings the single take of the earlier version into it, once. */
export async function loadProject(songId) {
  const record = await projects.get(songId);
  const project = { ...newProject(songId), ...record?.current };
  if (!project.migrated) {
    const old = await oldTakes.get(songId);
    if (old) {
      const id = `legacy-${songId}`; // one name, so that doing this again changes nothing
      const { samples, sampleRate, start, key = 0, speed = 1, guide, kind } = old;
      await takeStore.put({ id, song: songId, name: 'Take 1', samples, sampleRate, start, key, speed, guide, kind, created: 0 });
      if (!project.takes.includes(id)) project.takes.push(id);
    }
    project.migrated = true;
    await saveProject(project);
  }
  return project;
}

export async function saveProject(project) {
  const record = await projects.get(project.id);
  await projects.put({ id: project.id, current: structuredClone(project), previous: record?.current ?? null });
}

export const previousRevision = async id => (await projects.get(id))?.previous ?? null;

export async function removeProject(songId) {
  for (const take of await takeStore.all()) if (take.song === songId) await takeStore.remove(take.id);
  await projects.remove(songId);
  await chunkStore.remove(songId);
  await oldTakes.remove(songId);
}
