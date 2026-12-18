const fs = require('node:fs');
const path = require('node:path');
const { exit } = require('node:process');

const { configureLogger, getLogger, shutdownLogger } = require('./logger');
const env = require('./environment-variables');
const { getVideoInfo, downloadThumbnail, downloadAudio } = require('./youtube-yt-dlp');
const { fetchPlaylistVideos } = require('./youtube-playlist');
const { postEpisode } = require('./spotify-puppeteer');
const { loadState, saveState, markVideoUploaded, seedStateWithVideos, getNewVideos } = require('./state');

const logger = getLogger();

function validateYoutubeVideoId(id) {
  if (id === undefined || id === null || typeof id !== 'string' || !id.trim()) {
    throw new Error('Id not present in JSON');
  }
  return id.trim();
}

function getYoutubeVideoIdFromFile() {
  try {
    const json = JSON.parse(fs.readFileSync(env.EPISODE_FILE_PATH, 'utf-8'));
    return validateYoutubeVideoId(json.id);
  } catch (err) {
    throw new Error(
      `Unable to get youtube video id: ${err}, please make sure that either the environment variable EPISODE_ID is set with a valid id or episode path is set correctly using the environment variables EPISODE_PATH and EPISODE_FILE`
    );
  }
}

function getYoutubeVideoId() {
  if (env.EPISODE_ID) {
    return validateYoutubeVideoId(env.EPISODE_ID);
  }
  return getYoutubeVideoIdFromFile();
}

function validateSpotifyCredentials(dryRun) {
  if (dryRun) {
    return;
  }
  if (!env.SPOTIFY_EMAIL || !env.SPOTIFY_PASSWORD) {
    throw new Error('SPOTIFY_EMAIL and SPOTIFY_PASSWORD must be set.');
  }
}

async function uploadVideoToSpotify(video) {
  let videoInfo = video;
  if (!videoInfo.uploadDate || !videoInfo.uploadDate.monthAsNumber || videoInfo.description === undefined) {
    videoInfo = await getVideoInfo(video.videoId);
  }
  logger.info(`title: ${videoInfo.title}`);
  logger.info(`description: ${videoInfo.description}`);
  logger.info(`Upload date: ${JSON.stringify(videoInfo.uploadDate)}`);

  if (env.LOAD_THUMBNAIL) {
    await downloadThumbnail(videoInfo.videoId);
  }
  await downloadAudio(videoInfo.videoId);

  logger.info('Posting episode to spotify');
  await postEpisode(videoInfo);
  return videoInfo;
}

function sortVideosOldestFirst(videos) {
  return [...videos].sort((a, b) => {
    const aTime = Date.parse(a.publishedAt || 0) || 0;
    const bTime = Date.parse(b.publishedAt || 0) || 0;
    return aTime - bTime;
  });
}

function recordUploadedInState(state, video) {
  try {
    markVideoUploaded(state, video, { title: video.title || '' });
    saveState(env.STATE_FILE, state);
  } catch (err) {
    logger.info(`-- Unable to update state file ${env.STATE_FILE}: ${err.message}`);
  }
}

async function runSingleVideoMode(state) {
  const youtubeVideoId = getYoutubeVideoId();
  logger.info(`Single video mode: ${youtubeVideoId}`);
  if (env.DRY_RUN) {
    logger.info(`[DRY RUN] Would upload YouTube video ${youtubeVideoId}`);
    return;
  }
  validateSpotifyCredentials(false);
  const youtubeVideoInfo = await uploadVideoToSpotify({ videoId: youtubeVideoId });
  recordUploadedInState(state, {
    videoId: youtubeVideoId,
    title: youtubeVideoInfo.title,
    publishedAt: '',
  });
}

async function runAudioFileMode() {
  const audioFilePath = path.resolve(env.UPLOAD_AUDIO_FILE);
  if (!fs.existsSync(audioFilePath)) {
    throw new Error(`UPLOAD_AUDIO_FILE does not exist: ${audioFilePath}`);
  }
  const title = env.EPISODE_TITLE || path.basename(audioFilePath, path.extname(audioFilePath));
  const videoInfo = {
    title,
    description: env.EPISODE_DESCRIPTION || '',
    url: '',
    uploadDate: null,
  };
  logger.info(`Audio file mode: ${audioFilePath}`);
  logger.info(`title: ${title}`);
  if (env.DRY_RUN) {
    logger.info(`[DRY RUN] Would upload audio file ${audioFilePath} as "${title}"`);
    return;
  }
  validateSpotifyCredentials(false);
  logger.info('Posting episode to spotify');
  await postEpisode(videoInfo, { audioFilePath });
}

async function runPlaylistMode(state) {
  logger.info(`Checking YouTube playlist ${env.YOUTUBE_PLAYLIST_ID}`);
  const videos = sortVideosOldestFirst(await fetchPlaylistVideos(env.YOUTUBE_PLAYLIST_ID));
  logger.info(`Playlist feed returned ${videos.length} video(s)`);
  if (videos.length === 0) {
    logger.info('Playlist is empty; nothing to do.');
    return;
  }

  if (!state.initialized) {
    if (!env.SYNC_EXISTING_VIDEOS) {
      logger.info(
        `First run: recording ${videos.length} existing playlist video(s) in ${env.STATE_FILE} without uploading them. ` +
          'New videos will be uploaded automatically from now on. ' +
          'Set SYNC_EXISTING_VIDEOS=true to upload videos that already exist in the playlist.'
      );
      if (env.DRY_RUN) {
        logger.info(`[DRY RUN] Would mark as already seen: ${videos.map((video) => video.videoId).join(', ')}`);
      } else {
        seedStateWithVideos(state, videos);
        saveState(env.STATE_FILE, state);
      }
      return;
    }
    logger.info('SYNC_EXISTING_VIDEOS is enabled, existing playlist videos will be uploaded');
    if (!env.DRY_RUN) {
      // eslint-disable-next-line no-param-reassign
      state.initialized = true;
      saveState(env.STATE_FILE, state);
    }
  }

  const newVideos = getNewVideos(videos, state);
  if (newVideos.length === 0) {
    logger.info('No new videos on the playlist.');
    return;
  }
  logger.info(`Found ${newVideos.length} new video(s): ${newVideos.map((video) => video.videoId).join(', ')}`);

  const maxVideosPerRun = Math.max(1, Math.floor(env.MAX_VIDEOS_PER_RUN));
  const batch = newVideos.slice(0, maxVideosPerRun);
  if (env.DRY_RUN) {
    batch.forEach((video) => logger.info(`[DRY RUN] Would upload ${video.videoId}: ${video.title}`));
    return;
  }
  validateSpotifyCredentials(false);
  if (newVideos.length > batch.length) {
    logger.info(
      `Uploading ${batch.length} of ${newVideos.length} new videos this run (MAX_VIDEOS_PER_RUN=${maxVideosPerRun}); ` +
        'the rest will be uploaded on the next run.'
    );
  }

  for (let index = 0; index < batch.length; index += 1) {
    const video = batch[index];
    logger.info(`--- Uploading ${video.videoId}: ${video.title}`);
    const uploaded = await uploadVideoToSpotify(video);
    markVideoUploaded(state, video, { title: uploaded.title || video.title });
    saveState(env.STATE_FILE, state);
  }
}

async function main() {
  const state = loadState(env.STATE_FILE);
  if (env.UPLOAD_AUDIO_FILE) {
    await runAudioFileMode();
    return;
  }
  if (env.YOUTUBE_PLAYLIST_ID) {
    await runPlaylistMode(state);
    return;
  }
  await runSingleVideoMode(state);
}

configureLogger();

main()
  .then(async () => {
    logger.info('Finished successfully.');
    await exitSuccess();
  })
  .catch(async (err) => {
    logger.error(`Posting youtube episode to spotify failed: ${err.message || err}`);
    if (err && err.stack) {
      logger.error(err.stack);
    }
    await exitFailure();
  });

async function exitSuccess() {
  await cleanUp();
  exit(0);
}

async function exitFailure() {
  await cleanUp();
  exit(1);
}

function cleanUp() {
  return new Promise((resolve) => {
    shutdownLogger(() => resolve());
  });
}
