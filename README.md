# Dog AI — reel remake pipeline

Rebuild viral reels with our own characters, keep the original audio and lip-sync,
and ship to TikTok + Instagram. Generation runs on **Alibaba Cloud Model Studio
happywan** (Wan 3.0 all-in-one reference video); composition and rendering run on
**HyperFrames** (HTML → MP4).

Full operating procedure: [REEL-FRAMEWORK.md](REEL-FRAMEWORK.md).

## Pipeline

```
shoot-script.json
      │  node scripts/generate_clips.mjs   (happywan: text-to-video / image-to-video / reference-to-video)
      ▼
media/scene_*.mp4  +  media/clips.json
      │  node scripts/build_composition.mjs  (lays clips on a 9:16 stage with captions)
      ▼
projects/<id>/index.html
      │  npx hyperframes render projects/<id> -o renders/<id>.mp4
      ▼
renders/<id>.mp4
```

## Requirements

- Node.js >= 22.19
- FFmpeg (the build script uses `ffprobe`; HyperFrames needs FFmpeg)
- `npm install` (installs HyperFrames)

## Setup

```bash
npm install
cp .env.example .env
# then edit .env:
#   DASHSCOPE_API_KEY=sk-...
#   WAN_REGION=ap-southeast-1          # must match your model/API-key region
#   WAN_WORKSPACE_ID=llm-xxxx          # happywan REQUIRES the workspace domain
```

> `happywan` can only be called through the workspace-specific domain
> `https://{WorkspaceId}.{region}.maas.aliyuncs.com`, not the classic
> `dashscope.aliyuncs.com` endpoint.

## Usage

1. Write a shoot-script JSON (see schema in `scripts/generate_clips.mjs` header).
2. Generate clips:

   ```bash
   node scripts/generate_clips.mjs scripts/shoot/test-reel.json
   ```

3. Build the composition:

   ```bash
   node scripts/build_composition.mjs scripts/shoot/test-reel.json
   ```

4. Render:

   ```bash
   npx hyperframes render projects/test-reel -o renders/test-reel.mp4
   ```

## Reference-to-video (character swap + same audio + lip-sync)

Feed the dogs as `reference_image` (Image 1 / Image 2), the original audio as
`reference_audio` (Audio 1), and optionally the original clip as `reference_video`
(Video 1) for motion. In the prompt, refer to assets by number and put spoken
dialogue in quotes so happywan lip-syncs it:

```json
{
  "id": "remake-reel",
  "defaults": { "resolution": "720P", "ratio": "9:16", "reference_task_type": "reference" },
  "media": [
    { "type": "reference_image", "url": "assets/dog_a.png" },
    { "type": "reference_image", "url": "assets/dog_b.png" },
    { "type": "reference_audio", "url": "assets/original.mp3" }
  ],
  "scenes": [
    { "id": 1, "prompt": "Image 1 [Dog A] walks in while Image 2 [Dog B] watches, saying: \"...\"", "duration": 4 }
  ]
}
```

- `assets/` is gitignored — keep the dog reference images and extracted audio there.
- Images and audio local paths are auto-encoded to base64 data URLs; `reference_video`
  must be a URL (upload to OSS or host publicly).

## Cost note

happywan bills input and output by video seconds, priced by output resolution.
Singapore list price: 720P = $0.1/sec generation + $0.1/sec input video
(~$1 for a 10s 720P reel). See the [happywan pricing docs](https://www.alibabacloud.com/help/en/model-studio/happywan).
