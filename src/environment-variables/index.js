const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const defaultValues = {
  EPISODE_ID: '',
  EPISODE_PATH: '.',
  EPISODE_FILE: 'episode.json',
  YOUTUBE_PLAYLIST_ID: '',
  STATE_FILE: 'state.json',
  MAX_VIDEOS_PER_RUN: 3,
  SYNC_EXISTING_VIDEOS: false,
  DRY_RUN: false,
  UPLOAD_AUDIO_FILE: '',
  EPISODE_TITLE: '',
  EPISODE_DESCRIPTION: '',
  SPOTIFY_EMAIL: '',
  SPOTIFY_PASSWORD: '',
  UPLOAD_TIMEOUT: 15 * 60 * 1000,
  WAIT_TIMEOUT: 60 * 1000,
  SAVE_AS_DRAFT: false,
  LOAD_THUMBNAIL: false,
  IS_EXPLICIT: false,
  IS_SPONSORED: false,
  URL_IN_DESCRIPTION: false,
  POSTPROCESSOR_ARGS: '',
  SET_PUBLISH_DATE: false,
  AUDIO_FILE_FORMAT: 'mp3',
  AUDIO_FILE_TEMPLATE: 'episode.%(ext)s',
  THUMBNAIL_FILE_FORMAT: 'jpg',
  THUMBNAIL_FILE_TEMPLATE: 'thumbnail.%(ext)s',
  PUPPETEER_HEADLESS: true,
  PUPPETEER_EXECUTABLE_PATH: '',
  // NOTE: The user agent should probably be updated regularly, for example when updating puppeteer version
  USER_AGENT: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  YTDLP_COOKIES: '',
  YTDLP_COOKIES_FILE: '',
};

const dotEnvVariables = parseDotEnvVariables();

function parseDotEnvVariables() {
  try {
    const envBuf = fs.readFileSync('.env');
    return dotenv.parse(envBuf);
  } catch (err) {
    return {};
  }
}

function getEnvironmentVariable(environmentVariableName) {
  const processValue = process.env[environmentVariableName];
  if (processValue !== undefined && processValue !== '') {
    return processValue;
  }
  const dotEnvValue = dotEnvVariables[environmentVariableName];
  if (dotEnvValue !== undefined && dotEnvValue !== '') {
    return dotEnvValue;
  }
  return defaultValues[environmentVariableName];
}

function getBoolean(value) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string') {
    return ['false', '0', 'no', 'off', ''].indexOf(value.trim().toLowerCase()) === -1;
  }
  return Boolean(value);
}

function getNumber(value, fallback) {
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return parsed;
}

function getTemplatedFileName(fileTemplate, fileFormat) {
  return fileTemplate.replace('%(ext)s', fileFormat);
}

function resolveStateFilePath(episodeDirectory, stateFileSetting) {
  if (path.isAbsolute(stateFileSetting)) {
    return stateFileSetting;
  }
  return path.join(episodeDirectory, stateFileSetting);
}

const episodeDirectory = getEnvironmentVariable('EPISODE_PATH');
const episodeFile = getEnvironmentVariable('EPISODE_FILE');
const stateFileSetting = getEnvironmentVariable('STATE_FILE');
const audioFileTemplate = getEnvironmentVariable('AUDIO_FILE_TEMPLATE');
const audioFileFormat = getEnvironmentVariable('AUDIO_FILE_FORMAT');
const thumbnailFileTemplate = getEnvironmentVariable('THUMBNAIL_FILE_TEMPLATE');
const thumbnailFileFormat = getEnvironmentVariable('THUMBNAIL_FILE_FORMAT');

module.exports = {
  EPISODE_ID: getEnvironmentVariable('EPISODE_ID'),
  EPISODE_PATH: episodeDirectory,
  EPISODE_FILE: episodeFile,
  EPISODE_FILE_PATH: path.join(episodeDirectory, episodeFile),
  YOUTUBE_PLAYLIST_ID: getEnvironmentVariable('YOUTUBE_PLAYLIST_ID'),
  STATE_FILE: resolveStateFilePath(episodeDirectory, stateFileSetting),
  MAX_VIDEOS_PER_RUN: getNumber(getEnvironmentVariable('MAX_VIDEOS_PER_RUN'), defaultValues.MAX_VIDEOS_PER_RUN),
  SYNC_EXISTING_VIDEOS: getBoolean(getEnvironmentVariable('SYNC_EXISTING_VIDEOS')),
  DRY_RUN: getBoolean(getEnvironmentVariable('DRY_RUN')),
  UPLOAD_AUDIO_FILE: getEnvironmentVariable('UPLOAD_AUDIO_FILE'),
  EPISODE_TITLE: getEnvironmentVariable('EPISODE_TITLE'),
  EPISODE_DESCRIPTION: getEnvironmentVariable('EPISODE_DESCRIPTION'),
  SPOTIFY_EMAIL: getEnvironmentVariable('SPOTIFY_EMAIL'),
  SPOTIFY_PASSWORD: getEnvironmentVariable('SPOTIFY_PASSWORD'),
  UPLOAD_TIMEOUT: getNumber(getEnvironmentVariable('UPLOAD_TIMEOUT'), defaultValues.UPLOAD_TIMEOUT),
  WAIT_TIMEOUT: getNumber(getEnvironmentVariable('WAIT_TIMEOUT'), defaultValues.WAIT_TIMEOUT),
  SAVE_AS_DRAFT: getBoolean(getEnvironmentVariable('SAVE_AS_DRAFT')),
  LOAD_THUMBNAIL: getBoolean(getEnvironmentVariable('LOAD_THUMBNAIL')),
  IS_EXPLICIT: getBoolean(getEnvironmentVariable('IS_EXPLICIT')),
  IS_SPONSORED: getBoolean(getEnvironmentVariable('IS_SPONSORED')),
  URL_IN_DESCRIPTION: getBoolean(getEnvironmentVariable('URL_IN_DESCRIPTION')),
  POSTPROCESSOR_ARGS: getEnvironmentVariable('POSTPROCESSOR_ARGS'),
  SET_PUBLISH_DATE: getBoolean(getEnvironmentVariable('SET_PUBLISH_DATE')),
  AUDIO_FILE_FORMAT: audioFileFormat,
  AUDIO_FILE_TEMPLATE: audioFileTemplate,
  THUMBNAIL_FILE_FORMAT: thumbnailFileFormat,
  THUMBNAIL_FILE_TEMPLATE: thumbnailFileTemplate,
  AUDIO_FILE: getTemplatedFileName(audioFileTemplate, audioFileFormat),
  THUMBNAIL_FILE: getTemplatedFileName(thumbnailFileTemplate, thumbnailFileFormat),
  PUPPETEER_HEADLESS: getBoolean(getEnvironmentVariable('PUPPETEER_HEADLESS')),
  PUPPETEER_EXECUTABLE_PATH: getEnvironmentVariable('PUPPETEER_EXECUTABLE_PATH'),
  USER_AGENT: getEnvironmentVariable('USER_AGENT'),
  YTDLP_COOKIES: getEnvironmentVariable('YTDLP_COOKIES'),
  YTDLP_COOKIES_FILE: getEnvironmentVariable('YTDLP_COOKIES_FILE'),
};
