/* eslint-disable no-param-reassign */
const fs = require('node:fs');
const path = require('node:path');

function createEmptyState() {
  return {
    initialized: false,
    uploaded: {},
  };
}

function normalizeUploadedEntry(entry) {
  if (!entry || typeof entry !== 'object') {
    return {};
  }
  return { ...entry };
}

/**
 * Loads the state file that remembers which YouTube videos were already uploaded.
 * Supports a missing file, the current object format, and a legacy array of video IDs.
 */
function loadState(stateFile) {
  if (!fs.existsSync(stateFile)) {
    return createEmptyState();
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch (err) {
    throw new Error(`Unable to parse state file ${stateFile}: ${err.message}`);
  }

  if (Array.isArray(parsed)) {
    const uploaded = {};
    parsed.forEach((videoId) => {
      if (typeof videoId === 'string' && videoId) {
        uploaded[videoId] = {};
      }
    });
    return { initialized: true, uploaded };
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid state file ${stateFile}: expected a JSON object`);
  }

  const uploaded = {};
  Object.entries(parsed.uploaded || {}).forEach(([videoId, entry]) => {
    uploaded[videoId] = normalizeUploadedEntry(entry);
  });

  return {
    initialized: Boolean(parsed.initialized),
    uploaded,
  };
}

function saveState(stateFile, state) {
  const directory = path.dirname(stateFile);
  fs.mkdirSync(directory, { recursive: true });
  const payload = {
    initialized: Boolean(state.initialized),
    updatedAt: new Date().toISOString(),
    uploaded: state.uploaded || {},
  };
  fs.writeFileSync(stateFile, `${JSON.stringify(payload, null, 2)}\n`);
}

function markVideoUploaded(state, video, details = {}) {
  const videoId = typeof video === 'string' ? video : video.videoId || video.id;
  if (!videoId) {
    return state;
  }
  const existing = typeof video === 'object' && video !== null ? video : {};
  state.uploaded[videoId] = {
    ...(state.uploaded[videoId] || {}),
    title: details.title || existing.title || '',
    publishedAt: existing.publishedAt || details.publishedAt || '',
    uploadedAt: new Date().toISOString(),
    ...details,
  };
  return state;
}

function seedStateWithVideos(state, videos) {
  videos.forEach((video) => {
    if (!state.uploaded[video.videoId]) {
      state.uploaded[video.videoId] = {
        title: video.title || '',
        publishedAt: video.publishedAt || '',
        uploadedAt: null,
        seeded: true,
      };
    }
  });
  state.initialized = true;
  return state;
}

function getNewVideos(videos, state) {
  return videos.filter((video) => !state.uploaded[video.videoId]);
}

module.exports = {
  createEmptyState,
  loadState,
  saveState,
  markVideoUploaded,
  seedStateWithVideos,
  getNewVideos,
};
