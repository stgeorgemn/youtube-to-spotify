const { parseDate } = require('../dateutils');

const YOUTUBE_PLAYLIST_FEED_URL = 'https://www.youtube.com/feeds/videos.xml?playlist_id=';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

function decodeXml(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(parseInt(number, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function getXmlTagValue(block, tagName) {
  const match = block.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i'));
  if (!match) {
    return '';
  }
  return decodeXml(match[1]);
}

/**
 * Parses the Atom feed of a YouTube playlist.
 * The feed returns the latest videos (usually up to 15), newest first.
 */
function parsePlaylistFeed(xml) {
  const entries = String(xml || '').match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const videos = [];
  const seen = new Set();

  entries.forEach((entry) => {
    const videoId =
      getXmlTagValue(entry, 'yt:videoId').trim() ||
      getXmlTagValue(entry, 'id')
        .trim()
        .replace(/^yt:video:/, '');
    if (!videoId || seen.has(videoId)) {
      return;
    }
    seen.add(videoId);

    const title = getXmlTagValue(entry, 'title').trim() || getXmlTagValue(entry, 'media:title').trim();
    const description = getXmlTagValue(entry, 'media:description');
    const publishedAt = getXmlTagValue(entry, 'published').trim();
    const linkMatch = entry.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i);
    const url = linkMatch ? decodeXml(linkMatch[1]) : `https://www.youtube.com/watch?v=${videoId}`;

    videos.push({
      videoId,
      title,
      description,
      url,
      publishedAt,
      uploadDate: parseDate(publishedAt),
    });
  });

  return videos;
}

async function fetchPlaylistVideos(playlistId) {
  if (!playlistId) {
    throw new Error('A YouTube playlist ID is required');
  }
  const feedUrl = `${YOUTUBE_PLAYLIST_FEED_URL}${encodeURIComponent(playlistId)}`;
  let response;
  try {
    response = await fetch(feedUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/atom+xml, application/xml, text/xml, */*',
      },
    });
  } catch (err) {
    throw new Error(`Unable to fetch playlist feed ${feedUrl}: ${err.message}`);
  }
  if (!response.ok) {
    throw new Error(`Unable to fetch playlist feed ${feedUrl}: HTTP ${response.status}`);
  }
  const xml = await response.text();
  return parsePlaylistFeed(xml);
}

module.exports = {
  fetchPlaylistVideos,
  parsePlaylistFeed,
};
