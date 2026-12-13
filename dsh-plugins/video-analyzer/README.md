# Video analyzer (watch reels)

Connects the local, open-source `vidlens` MCP server so the agent can "watch" a
short video from a link — Instagram Reels, YouTube Shorts, X, and TikTok.

It downloads the video with `yt-dlp`, transcribes speech with `faster-whisper`
(local, no API keys), and extracts keyframes at scene cuts. The agent then reads
the transcript and frames to analyze the hook and write a matching shoot script.

## Tools this adds

- `analyze_video(url)` — metadata, caption, timestamped transcript, keyframes
- `get_transcript(url)` — metadata, caption, transcript only (cheaper)
- `list_videos(url)` — a YouTube channel/playlist or TikTok profile's Shorts

## First run

The first time you analyze a video, `faster-whisper` downloads a speech model
(about 1.6 GB for the default `large-v3-turbo`). Subsequent runs are cached.

## Notes

- Requires `uv`/`uvx` (installed) and `ffmpeg`/`ffprobe` (installed).
- If Instagram asks for login or rate-limits, log into Instagram in Chrome and
  set `VIDEO_ANALYZER_COOKIES_BROWSER=chrome` in this server's config.
- Downloads public videos for personal analysis; respect creators' copyright.
