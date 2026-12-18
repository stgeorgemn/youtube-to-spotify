# Y2S = YouTube to Spotify

This project uploads new videos from a YouTube playlist (for example, weekly sermons) to a Spotify for Creators / Podcasters show as podcast episodes.

It runs in GitHub Actions on a schedule, checks a YouTube playlist RSS feed, downloads the audio of new videos with yt-dlp, and publishes each episode through the Spotify for Creators web upload wizard with Puppeteer.

You can also use it to upload a single YouTube video or a local audio file (for example, a Zoom Bible study recording).

> **Note:** Spotify has no public upload API for podcasters, so this project drives the Spotify for Creators website in a headless browser. Spotify changes its website from time to time, and the login flow can ask for extra verification. If the upload fails, download the `upload-failure-screenshot` artifact from the failed workflow run and check the Troubleshooting section.

## How it works

The included workflow is `.github/workflows/sync-sermons.yml`.

1. It runs every 4 hours (`cron: '17 */4 * * *'`), when `episode.json` changes on `main`, or when you start it manually with **Run workflow**.
2. It reads the public RSS feed of the playlist (`YOUTUBE_PLAYLIST_ID`). No YouTube API key is needed.
3. It compares the videos in the feed with `state.json`, which remembers which videos were already handled.
4. For each new video (oldest first, up to `MAX_VIDEOS_PER_RUN`, default 3):
   - downloads the audio with yt-dlp (and the thumbnail when `LOAD_THUMBNAIL` is on),
   - fills the Spotify upload wizard (title, description, options, draft/publish/schedule),
   - saves the video in `state.json` immediately after a successful upload.
5. The workflow commits the updated `state.json` back to the repository, so the same video is not uploaded twice.
6. If a run fails halfway (for example, on the second of three videos), the next run continues with the videos that are not in `state.json` yet.

**First run:** the first successful playlist run adds all videos that are currently in the playlist to `state.json` as "seen" and uploads nothing. This prevents a new setup from publishing your whole back catalogue at once. From then on, every new video in the playlist is uploaded automatically. To upload the current videos too, start the workflow manually with **sync_existing** checked (or set the repository variable `SYNC_EXISTING_VIDEOS` to `true` for one run).

The playlist RSS feed returns the latest videos (usually up to 15). If you add more than that between two runs, the oldest ones can drop out of the feed. Run more often or use **Run workflow** with a specific `video_id` for such videos.

## Setup on GitHub

1. Use this repository as your own (fork it or copy it). The workflow runs from your repository and uses your repository's secrets and variables.
2. Open **Settings -> Secrets and variables -> Actions**.
3. Under **Secrets**, add:
   - `SPOTIFY_EMAIL`: the email address of your Spotify account.
   - `SPOTIFY_PASSWORD`: the password of your Spotify account.
   - `YTDLP_COOKIES` (recommended, see below): YouTube cookies, so YouTube does not block the download with "Sign in to confirm you're not a bot".
4. Under **Variables**, add:
   - `YOUTUBE_PLAYLIST_ID`: the playlist ID. In a playlist URL like `https://www.youtube.com/playlist?list=PLxxxxxxxx`, the ID is the value after `list=`.
5. Optional: add more **Variables** from the table below.
6. Go to **Actions -> Sync YouTube sermons to Spotify -> Run workflow**. For the first run, check `dry_run` to test, or just run it to seed `state.json`.
7. Make sure workflow permissions allow writes: **Settings -> Actions -> General -> Workflow permissions -> Read and write permissions** (the workflow also requests `contents: write`).

After the first run, review `state.json` in the repository. It should contain the current playlist videos with `"seeded": true` and no `uploadedAt` value. The next new video added to the playlist will be uploaded on the next scheduled run.

### YouTube cookies (important)

YouTube now blocks many downloads from GitHub Actions and other servers with:

```
ERROR: [youtube] ...: Sign in to confirm you're not a bot
```

To fix this, export cookies from a browser where you are signed in to YouTube:

1. Install a cookies exporter extension (for example, "Get cookies.txt LOCALLY" for Chrome/Firefox).
2. Open `https://www.youtube.com` while signed in and export cookies in Netscape `cookies.txt` format.
3. Copy the whole content of the file into the `YTDLP_COOKIES` secret. Base64 of the same text also works.
4. Do not commit cookies to the repository. They are secrets and give access to your YouTube session.

Cookies can expire or be revoked. If downloads start failing with the bot check again, export fresh cookies and update the secret. A signed-out browser cookie export (`CONSENT` and similar) usually does not pass the check; use an account you are comfortable using from the runner. Using cookies may violate YouTube's Terms of Service, so decide for yourself. As an alternative, avoid YouTube's bot check by downloading the audio on your own computer and uploading it as a local audio file, or by passing a direct audio URL in a custom step.

### Repository variables and secrets

Set these as **Variables** unless marked as a secret. All are optional except `YOUTUBE_PLAYLIST_ID`.

| Name | Default | Description |
| --- | --- | --- |
| `YOUTUBE_PLAYLIST_ID` | none | Playlist to watch. Required for scheduled sync. |
| `MAX_VIDEOS_PER_RUN` | `3` | Maximum number of new videos to upload in one run. |
| `SYNC_EXISTING_VIDEOS` | `false` | If `true` on first run, upload videos already in the playlist instead of only seeding state. |
| `SAVE_AS_DRAFT` | `false` | Save the episode as a draft instead of publishing it. |
| `LOAD_THUMBNAIL` | `false` | Download the YouTube thumbnail and set it as episode art. |
| `IS_EXPLICIT` | `false` | Mark the episode as explicit. |
| `IS_SPONSORED` | `false` | Mark the episode as containing promotional/sponsored content. |
| `URL_IN_DESCRIPTION` | `false` | Add the YouTube URL at the end of the description. |
| `SET_PUBLISH_DATE` | `false` | Schedule the episode for the YouTube upload date instead of publishing now. Does not apply to drafts. |
| `POSTPROCESSOR_ARGS` | empty | Extra ffmpeg arguments for yt-dlp. Example: `ExtractAudio+ffmpeg:-ac 1` converts to mono. |
| `WAIT_TIMEOUT` | `60000` | Milliseconds to wait for Spotify page elements. |
| `UPLOAD_TIMEOUT` | `900000` | Milliseconds to wait for the audio upload to finish (default 15 minutes). |
| `USER_AGENT` | Chrome 137 UA | Browser user agent used by Puppeteer. |

Secrets:

| Name | Description |
| --- | --- |
| `SPOTIFY_EMAIL` | Spotify account email. Required to publish. |
| `SPOTIFY_PASSWORD` | Spotify account password. Required to publish. |
| `YTDLP_COOKIES` | Netscape-format YouTube cookies (or base64 of them). Strongly recommended. |
| `YTDLP_COOKIES_FILE` | Path to a cookie file on the runner (local use mostly). |

You can also set these in a local `.env` file (see `.env.sample`).

## Manual workflow runs

Open **Actions -> Sync YouTube sermons to Spotify -> Run workflow**:

- `dry_run`: show which videos would be uploaded, without downloading or uploading anything. Use this to test the playlist and state setup.
- `video_id`: upload one specific YouTube video by ID and skip the playlist check. This works even without `YOUTUBE_PLAYLIST_ID`. It also marks that video in `state.json`, so the scheduled sync will not upload it again.
- `playlist_id`: check a different playlist for this run only.
- `sync_existing`: on a fresh state, upload all current playlist videos instead of only recording them. This uploads the whole playlist (limited by `MAX_VIDEOS_PER_RUN` per run), oldest first.
- `save_as_draft`: save the episode as a draft instead of publishing it. Use this with `video_id` for a safe test of the Spotify login and upload flow.

You can also trigger a single upload by changing `episode.json` (`{"id": "YOUTUBE_VIDEO_ID"}`) and pushing it to `main`. The push trigger only looks at `episode.json`.

## Uploading a local audio file (Zoom recordings)

The tool can upload an audio file directly instead of a YouTube video. Run it locally (not through the scheduled workflow):

```bash
UPLOAD_AUDIO_FILE=/path/to/zoom-recording.mp3 \
EPISODE_TITLE="Bible study - John 3" \
EPISODE_DESCRIPTION="Recording of our Zoom Bible study." \
SPOTIFY_EMAIL="you@example.com" \
SPOTIFY_PASSWORD="your-password" \
npm start
```

- `EPISODE_TITLE` is optional; it defaults to the file name without extension.
- `EPISODE_DESCRIPTION` is optional.
- `DRY_RUN=true` only checks the file and prints what would happen.
- `SAVE_AS_DRAFT=true`, `LOAD_THUMBNAIL`, `IS_EXPLICIT`, `IS_SPONSORED` and the other options above also apply.
- For a thumbnail, set `THUMBNAIL_FILE_TEMPLATE` / `THUMBNAIL_FILE_FORMAT` so that `thumbnail.jpg` exists in the working directory and set `LOAD_THUMBNAIL=true`.

Do not put your password into shared shell history on a shared machine; use a local `.env` file instead.

## Local development

Requirements:

- Node.js 22 (Node 18+ may work, Node 22 is tested in the workflow and Docker image)
- Python 3.11+ (yt-dlp is a Python zipapp on Linux)
- `ffmpeg` in `PATH`
- Deno in `PATH` (yt-dlp uses it as the JavaScript runtime for YouTube)
- Chrome for Puppeteer

```bash
npm ci
npx puppeteer browsers install chrome
cp .env.sample .env
# edit .env with your credentials and playlist ID or UPLOAD_AUDIO_FILE
npm test
npm start
```

`npm ci` also downloads Chrome for Puppeteer by default. If you use your own Chrome/Chromium, set `PUPPETEER_EXECUTABLE_PATH`.

## Editing files and testing the workflow

- `DRY_RUN=true YOUTUBE_PLAYLIST_ID=PL... STATE_FILE=/tmp/state.json npm start` checks the playlist feed and state logic without downloading or logging in to Spotify.
- `episode.json` at the repository root is used in single-video mode when `EPISODE_ID` and `YOUTUBE_PLAYLIST_ID` are not set. `EPISODE_PATH` (default `.`) and `EPISODE_FILE` (default `episode.json`) can point somewhere else.
- `STATE_FILE` (default `state.json`) is resolved relative to `EPISODE_PATH` when it is not an absolute path.
- Logs are written to `logs/` in the working directory. On upload failure, a screenshot is saved to `logs/screenshot.png`. The GitHub workflow uploads it as the `upload-failure-screenshot` artifact.

## Docker

The Dockerfile is based on Ubuntu 24.04 with Node.js 22, Python 3.12, ffmpeg, Deno and Chrome in `/opt/puppeteer`. It supports mounting or copying `episode.json` and `state.json` and running with environment variables:

```bash
docker build -t youtube-to-spotify .
docker run --rm \
  -e SPOTIFY_EMAIL=you@example.com \
  -e SPOTIFY_PASSWORD=your-password \
  -e YOUTUBE_PLAYLIST_ID=PLxxxxxxxx \
  -e STATE_FILE=/data/state.json \
  -v "$PWD/data:/data" \
  youtube-to-spotify
```

`/app/entrypoint.sh` runs `node /app/src/index.js`.

## Troubleshooting

- **"YouTube asked for sign-in (bot check)"**: add fresh cookies to `YTDLP_COOKIES` (see above), or upload a local audio file instead.
- **Chrome or browser launch errors**: run `npx puppeteer browsers install chrome` and make sure the Chrome system libraries are installed (the Dockerfile lists them). In GitHub Actions, the browser cache is stored in `~/.cache/puppeteer` and restored between runs.
- **Login fails or asks for a code**: Spotify may ask for a 6-digit email code or a "Log in with a password" step on new devices. The script clicks "Log in with a password" when Spotify offers it. If Spotify still requires a 6-digit email code, the run stops with an error because the script cannot read your email. Sign in once in a normal browser to verify the device, or check the `upload-failure-screenshot` artifact and the logs.
- **Upload timed out**: increase `UPLOAD_TIMEOUT` for long videos, or `WAIT_TIMEOUT` for slow pages.
- **A video was uploaded but `state.json` was not committed**: the next run can upload it again. Check that the workflow has `contents: write` permission and that branch protection allows `github-actions[bot]` to push. If you need to fix the state by hand, add the video ID under `uploaded` in `state.json` and commit.
- **Wrong video uploaded twice / want to retry a video**: remove its entry from `uploaded` in `state.json`, commit, then run the workflow with `video_id` or wait for the next sync.
- **"No playlist configured"**: add the `YOUTUBE_PLAYLIST_ID` repository variable (under Variables, not Secrets).
- **No new videos found, but a video is on the playlist**: YouTube's playlist feed shows the latest ~15 entries and updates with a delay; check that the video is public (not private/unlisted) and appears in the playlist feed, or use **Run workflow** with `video_id`.

## Limitations

- Spotify for Creators has no public upload API, so this tool automates the web interface. Spotify can change selectors or add login checks at any time.
- The tool does not bypass two-factor authentication or email verification codes. If Spotify requires a 6-digit email code, the upload fails with an error.
- Only public playlist entries appear in the RSS feed. Unlisted videos need a `video_id` run.
- Please respect GitHub's Terms of Service and YouTube's Terms of Service when using scheduled workflows and cookies.

## License

MIT

## Credits

This repository is based on [youtube-to-spotify](https://github.com/Schroedinger-Hat/youtube-to-spotify) by Schrödinger Hat and contributors, originally created to publish YouTube videos as Spotify podcast episodes.
