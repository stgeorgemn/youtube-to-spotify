const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const youtubedl = require('youtube-dl-exec');
const env = require('../environment-variables');
const { parseDate } = require('../dateutils');
const { getLogger } = require('../logger');

const logger = getLogger();

const CONNECTION_TIMEOUT_IN_MS = 60000;
let cookieFilePath;

const youtubeDlOptions = {
  noCheckCertificates: true,
  noWarnings: true,
  preferFreeFormats: true,
  noPlaylist: true,
  retries: 3,
  fragmentRetries: 3,
  extractorRetries: 3,
};

function getVideoUrl(videoId) {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * Writes YTDLP_COOKIES (raw Netscape cookie text or base64 of it) to a temporary file
 * and returns its path. YTDLP_COOKIES_FILE is also supported.
 */
function getCookieFilePath() {
  if (cookieFilePath !== undefined) {
    return cookieFilePath;
  }
  cookieFilePath = null;

  if (env.YTDLP_COOKIES_FILE) {
    if (fs.existsSync(env.YTDLP_COOKIES_FILE)) {
      cookieFilePath = env.YTDLP_COOKIES_FILE;
      return cookieFilePath;
    }
    logger.info(`-- YTDLP_COOKIES_FILE was set but not found: ${env.YTDLP_COOKIES_FILE}`);
  }

  if (!env.YTDLP_COOKIES || !env.YTDLP_COOKIES.trim()) {
    return cookieFilePath;
  }

  let cookieText = env.YTDLP_COOKIES;
  if (!cookieText.includes('\t') && !cookieText.startsWith('# Netscape')) {
    try {
      const decoded = Buffer.from(cookieText.trim(), 'base64').toString('utf8');
      if (decoded.includes('\t') || decoded.startsWith('# Netscape')) {
        cookieText = decoded;
      }
    } catch (err) {
      // keep raw value
    }
  }

  const targetPath = path.join(os.tmpdir(), `yt-dlp-cookies-${process.pid}.txt`);
  fs.writeFileSync(targetPath, cookieText.endsWith('\n') ? cookieText : `${cookieText}\n`, { mode: 0o600 });
  cookieFilePath = targetPath;
  logger.info('-- Using YouTube cookies from YTDLP_COOKIES');
  return cookieFilePath;
}

function getBaseOptions() {
  const options = { ...youtubeDlOptions };
  const cookies = getCookieFilePath();
  if (cookies) {
    options.cookies = cookies;
  }
  return options;
}

function formatYoutubeError(action, err) {
  const raw = String((err && (err.stderr || err.message)) || err);
  const isBotCheck = /confirm you.?re not a bot|LOGIN_REQUIRED|use --cookies/i.test(raw);
  if (isBotCheck) {
    return new Error(
      `Unable to ${action}: YouTube asked for sign-in (bot check). ` +
        'Add a YouTube cookies secret named YTDLP_COOKIES (see README) and run again. ' +
        `Details: ${raw}`
    );
  }
  return new Error(`Unable to ${action}: ${raw}`);
}

function getDownloadThumbnailOptions() {
  return {
    ...getBaseOptions(),
    skipDownload: true,
    writeThumbnail: true,
    convertThumbnails: env.THUMBNAIL_FILE_FORMAT,
    o: env.THUMBNAIL_FILE_TEMPLATE,
  };
}

function getDownloadAudioOptions() {
  const options = {
    ...getBaseOptions(),
    f: 'bestaudio/best',
    x: true,
    forceOverwrites: true,
    audioFormat: env.AUDIO_FILE_FORMAT,
    o: env.AUDIO_FILE_TEMPLATE,
  };
  if (env.POSTPROCESSOR_ARGS && env.POSTPROCESSOR_ARGS.length > 0) {
    options.postprocessorArgs = env.POSTPROCESSOR_ARGS;
  }
  return options;
}

async function getVideoInfo(videoId) {
  logger.info(`Getting JSON video info for video id ${videoId}`);
  try {
    const result = await youtubedl(
      getVideoUrl(videoId),
      {
        ...getBaseOptions(),
        dumpSingleJson: true,
      },
      { timeout: CONNECTION_TIMEOUT_IN_MS }
    );
    return {
      videoId,
      title: result.title,
      description: result.description,
      url: result.original_url || getVideoUrl(videoId),
      uploadDate: parseDate(result.upload_date),
    };
  } catch (err) {
    throw formatYoutubeError('get video info', err);
  }
}

async function downloadThumbnail(videoId) {
  try {
    logger.info(`Downloading thumbnail for video id ${videoId}`);
    await youtubedl(getVideoUrl(videoId), getDownloadThumbnailOptions());
    logger.info(`Downloaded thumbnail for video id ${videoId}`);
  } catch (err) {
    throw formatYoutubeError('download video thumbnail', err);
  }
}

async function downloadAudio(videoId) {
  try {
    logger.info(`Downloading audio for video id ${videoId}`);
    await youtubedl(getVideoUrl(videoId), getDownloadAudioOptions());
    logger.info(`Downloaded audio for video id ${videoId}`);
  } catch (err) {
    throw formatYoutubeError('download audio', err);
  }
}

module.exports = {
  getVideoInfo,
  downloadThumbnail,
  downloadAudio,
  getCookieFilePath,
};
