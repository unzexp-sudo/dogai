# Reel Remake Framework (Standing Operating Procedure)

Operated by: lead (root agent) · Workspace: `Dog AI`
Scope: take a viral reel, rebuild it with OUR characters, same audio, and ship it to TikTok + Instagram.

## Our characters (2 dogs)

| Slot | Identity | Breed | Reference images |
|---|---|---|---|
| DOG A | _TBD_ | _TBD_ | front face · side profile · full body |
| DOG B | _TBD_ | _TBD_ | front face · side profile · full body |

## The 9-step pipeline

1. **Analyze** the link — surface, duration, audio/lip-sync, caption, engagement, hook formula.
2. **Count main characters** → 1, 2, or multiple.
3. **Map** — 1 → DOG A (or B), 2 → DOG A + DOG B.
4. **If >2 → reduce to the two main characters** using the classifier below.
5. **Keep the original audio**; lip-sync if the original has spoken dialogue.
6. **Produce second-by-second visuals** — shot list + exact image/video prompts.
7. **Preview** — user stops and corrects anything wrong.
8. **Download / assemble** the finished video.
9. **Caption + ≤5 hashtags → user approval → auto-post** to TikTok + Instagram.

## Character classifier (the ">2 characters" rule)

Score every visible person/animal 0–5; keep the top two; everyone else = background/extras.

| Signal | Points |
|---|---|
| Camera focus — close-ups, centering, shallow depth of field | 2 full / 1 partial / 0 background |
| Screen presence — % of video meaningfully occupied | 2 (≥50%) / 1 (15–50%) / 0 (<15%) |
| Narrative agency — drives the action/joke vs. scenery | 1 |
| Audio/lip-sync — speaks, or scene is built on their sound | 1 |

- Tiebreak: camera focus beats screen presence.
- Extras are removed by tight-crop, reframing, or background replacement.
- If an "extra" is actually central to the action and can't be removed, flag and ask before proceeding.

## Generation & preview

- Lead writes a **shoot-script JSON** (storyboard, per-scene prompts, reference media).
- Character replacement + same audio + lip-sync are done by **happywan reference-to-video**:
  - `reference_image` = our dogs (Image 1 / Image 2), `reference_audio` = original audio (Audio 1), `reference_video` = original clip for motion (Video 1).
  - Prompts use asset numbers and quoted dialogue for lip-sync.
- Generate clips → compose → render with the in-repo pipeline (below).
- Preview each clip; user stops and corrects anything wrong.

## Pipeline (tech stack)

| Step | Command / file |
|---|---|
| Generate clips (happywan) | `node scripts/generate_clips.mjs <shoot-script.json>` → `media/scene_*.mp4` + `media/clips.json` |
| Build composition | `node scripts/build_composition.mjs <shoot-script.json>` → `projects/<id>/index.html` |
| Render reel | HyperFrames render → `renders/<id>.mp4` |

- Config lives in `.env` (gitignored): `DASHSCOPE_API_KEY`, `WAN_REGION`, `WAN_WORKSPACE_ID`, `WAN_MODEL=happywan`.
- Dog reference images go under `assets/` (gitignored), referenced from the shoot script.

## Download

- Try direct download of the source video/audio; if the source blocks it, user drops the file into `Dog AI`.

## Posting

| Platform | Method | Status |
|---|---|---|
| Instagram | Publora API (Business/Creator account) | needs `PUBLORA_API_KEY` + `INSTAGRAM_PLATFORM_ID` |
| TikTok | _TBD_ | no native tool in this DSH profile — mechanism to confirm |

## Posting rules

- Caption max 5 hashtags (sized: niche / mid / broad, not 30).
- Approve before publish. No bait engagement ("comment YES", "double tap").
