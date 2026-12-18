const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parsePlaylistFeed } = require('../src/youtube-playlist');
const { parseDate, toLocalDate } = require('../src/dateutils');
const { loadState, saveState, markVideoUploaded, seedStateWithVideos, getNewVideos } = require('../src/state');
const { buildEpisodeFields } = require('../src/spotify-puppeteer');

const sampleFeed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>yt:video:NEWVIDEO123</id>
    <yt:videoId>NEWVIDEO123</yt:videoId>
    <title>Sunday Sermon &amp; Prayer</title>
    <published>2026-12-14T15:00:00+00:00</published>
    <media:group>
      <media:description>Read John 3:16 &lt;3
Second line</media:description>
    </media:group>
    <link rel="alternate" href="https://www.youtube.com/watch?v=NEWVIDEO123"/>
  </entry>
  <entry>
    <id>yt:video:OLDVIDEO456</id>
    <yt:videoId>OLDVIDEO456</yt:videoId>
    <title><![CDATA[Advent Study]]></title>
    <published>2026-12-07T15:00:00+00:00</published>
    <media:group>
      <media:description>Study notes</media:description>
    </media:group>
  </entry>
</feed>`;

test('parsePlaylistFeed reads ids, titles, descriptions and dates', () => {
  const videos = parsePlaylistFeed(sampleFeed);
  assert.equal(videos.length, 2);
  assert.equal(videos[0].videoId, 'NEWVIDEO123');
  assert.equal(videos[0].title, 'Sunday Sermon & Prayer');
  assert.match(videos[0].description, /Read John 3:16 <3\nSecond line/);
  assert.equal(videos[0].uploadDate.year, '2026');
  assert.equal(videos[0].uploadDate.monthAsNumber, '12');
  assert.equal(videos[0].uploadDate.day, '14');
  assert.equal(videos[1].videoId, 'OLDVIDEO456');
  assert.equal(videos[1].title, 'Advent Study');
  assert.equal(videos[1].url, 'https://www.youtube.com/watch?v=OLDVIDEO456');
});

test('parseDate supports compact and ISO dates', () => {
  assert.deepEqual(parseDate('20231022'), {
    year: '2023',
    month: 'Oct',
    monthAsNumber: '10',
    monthAsFullWord: 'October',
    day: '22',
  });
  const iso = parseDate('2026-12-18T14:31:35+00:00');
  assert.equal(iso.monthAsFullWord, 'December');
  assert.equal(iso.day, '18');
  const localDate = toLocalDate(iso);
  assert.equal(localDate.getFullYear(), 2026);
  assert.equal(localDate.getMonth(), 11);
  assert.equal(localDate.getDate(), 18);
});

test('state seeds existing videos, then selects only new videos', () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'y2s-state-'));
  const stateFile = path.join(tempDirectory, 'state.json');
  try {
    const empty = loadState(stateFile);
    assert.equal(empty.initialized, false);
    assert.deepEqual(empty.uploaded, {});

    const firstVideo = { videoId: 'AAA', title: 'First', publishedAt: '2026-01-01T00:00:00+00:00' };
    const secondVideo = { videoId: 'BBB', title: 'Second', publishedAt: '2026-01-08T00:00:00+00:00' };
    seedStateWithVideos(empty, [firstVideo]);
    saveState(stateFile, empty);

    const loaded = loadState(stateFile);
    assert.equal(loaded.initialized, true);
    assert.ok(loaded.uploaded.AAA);
    assert.equal(loaded.uploaded.AAA.uploadedAt, null);

    const newVideos = getNewVideos([firstVideo, secondVideo], loaded);
    assert.deepEqual(
      newVideos.map((video) => video.videoId),
      ['BBB']
    );

    markVideoUploaded(loaded, secondVideo);
    saveState(stateFile, loaded);
    const reloaded = loadState(stateFile);
    assert.ok(reloaded.uploaded.BBB.uploadedAt);
    assert.equal(getNewVideos([firstVideo, secondVideo], reloaded).length, 0);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('single-video run before first playlist sync does not skip seeding', () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'y2s-state-'));
  const stateFile = path.join(tempDirectory, 'state.json');
  try {
    const state = loadState(stateFile);
    markVideoUploaded(state, { videoId: 'MANUAL1', title: 'Manual upload' });
    saveState(stateFile, state);

    const beforePlaylist = loadState(stateFile);
    assert.equal(beforePlaylist.initialized, false);
    assert.ok(beforePlaylist.uploaded.MANUAL1);

    seedStateWithVideos(beforePlaylist, [
      { videoId: 'OLD1', title: 'Old one' },
      { videoId: 'OLD2', title: 'Old two' },
    ]);
    assert.equal(beforePlaylist.initialized, true);
    assert.deepEqual(
      getNewVideos([{ videoId: 'OLD1' }, { videoId: 'OLD2' }, { videoId: 'MANUAL1' }], beforePlaylist),
      []
    );
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('loadState accepts legacy array of video ids', () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'y2s-state-'));
  const stateFile = path.join(tempDirectory, 'state.json');
  try {
    fs.writeFileSync(stateFile, JSON.stringify(['VIDEO1', 'VIDEO2']));
    const state = loadState(stateFile);
    assert.equal(state.initialized, true);
    assert.deepEqual(Object.keys(state.uploaded).sort(), ['VIDEO1', 'VIDEO2']);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('buildEpisodeFields supplies required title and description', () => {
  const fields = buildEpisodeFields({
    title: '   ',
    description: '',
    url: 'https://www.youtube.com/watch?v=TEST',
  });
  assert.equal(fields.title, 'New episode');
  assert.equal(fields.description, 'Video: https://www.youtube.com/watch?v=TEST');
});
