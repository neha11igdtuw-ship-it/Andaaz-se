# Andaaz Se

Turn a cook's spoken, by-estimate commentary ("thoda sa", "acha sa", "ek chutki") into a recipe a first-timer can follow.

Built for the WeMakeDevs × AWS **Winter Hacks** (idea: *Andaaz Se*). The hard part from the brief is lining up what the cook says with what the cook does, when "thoda sa" comes with a gesture the microphone cannot capture.

## How it works

1. **Listen.** Amazon Transcribe (hi-IN + en-IN code-switching) gives word-level timestamps.
2. **Find the guesswork.** A Hinglish/Devanagari lexicon locates vague phrases and turns each into a short time window.
3. **Draft.** Gemini (Google AI, free tier) extracts ingredients and steps from the transcript. Stated numbers are kept; vague phrases are kept verbatim, never turned into invented numbers.
4. **Watch.** The browser extracts a few JPEG frames per window from the local video and uploads only those. Gemini (multimodal) estimates amounts against objects of known size (katori, spoons, palm) and notes visible doneness cues.
5. **Calibrate.** `packages/core/src/calibrate.ts` combines what was said with what was seen. Order of trust: exact number > video that agrees with the phrase's typical range > typical range alone > unknown. A video estimate that contradicts the phrase lowers confidence and asks the user instead of being silently trusted.
6. **Ask.** Anything still uncertain becomes one question with tap-to-answer options.

```
Browser ──PUT──▶ S3 ◀── Transcribe
   │                        │
   ▼                        ▼
API Gateway ─▶ Lambda ─▶ Step Functions
                          transcribe ▸ plan windows ▸ draft (Gemini)
                          ▸ wait for frames ▸ analyse windows (Gemini, parallel)
                          ▸ assemble ▸ DynamoDB
```

## Layout

| Path | Purpose |
| --- | --- |
| `packages/core` | Pure TypeScript: schemas (Zod), lexicon, calibration, windowing, assembly, prompts. No AWS imports. Shared by browser and Lambda. Most tests live here. |
| `services/pipeline` | One small Lambda per pipeline step, plus the API handler. Thin wrappers around `core`. |
| `infra` | AWS CDK (TypeScript): storage, pipeline/state machine, HTTP API, CloudFront hosting. |
| `apps/web` | React + Vite UI. Extracts frames in the browser. |

Extending: new ingredient classes or phrases go in `core/src/lexicon.ts`; new pipeline steps are a handler in `services/pipeline/src/handlers` plus one state in `infra/lib/pipeline.ts`; new API routes go in the handler's `ROUTES` map and `infra/lib/api.ts`. DynamoDB is single-table with `pk/sk` prefixes, so new item types do not need a new table.

## Run locally (no AWS needed)

```bash
npm install
npm test                 # core + pipeline unit tests
npm run typecheck
npm run dev:web:mock     # UI against a built-in mock pipeline
```

## Deploy to AWS

Prerequisites: AWS credentials configured, `cdk bootstrap` run once for the account/region, and a Gemini API key stored once in SSM (never paste it into code or chat):

```bash
aws ssm put-parameter --name /andaaz/gemini-api-key --type SecureString --value "<your key>" --region ap-south-1
```

```bash
export CDK_DEFAULT_REGION=ap-south-1
npm run deploy
```

This builds the web app, then deploys everything. The outputs include `SiteUrl` (the app) and `ApiUrl`.

## Known limits (be upfront about these in the writeup)

- Quantities are **estimates with a stated confidence**, not measurements. Pinches of spice are not visible on camera; those fall back to a typical range and a question to the user.
- The API has **no authentication** yet and is only globally rate-limited. Before real traffic: add Cognito, a per-user quota or WAF rate rule, and restrict CORS (currently `*`) to the CloudFront domain.
- Uploads are checked for existence and a 200 MB cap when processing starts, but presigned PUTs themselves have no size limit (switch to presigned POST with `content-length-range`). Frame uploads are not size-bounded.
- Only formats Amazon Transcribe accepts are allowed (MP4, WebM, MP3, M4A, WAV, Ogg, FLAC). iPhone `.mov` files must be converted to MP4 first.
- IAM is scoped to Transcribe job names and the one SSM parameter holding the key. Transcript text and frames go to Google's Gemini API, so use only your own videos.
- Recordings contain people's voices. Objects expire after 30 days; get the speaker's consent before uploading someone else's video.
- Accuracy has not been measured yet. Plan: run 3 to 5 real recipe videos and compare against the cook's own written quantities.

## Winter Hacks submission checklist

- [ ] Repo is **public**; commit history starts on or after Dec 17 (this repo was initialised Dec 20).
- [ ] Deployed on AWS and the **demo video shows AWS in use** (console, Step Functions run, etc.), not just a mention in the writeup.
- [ ] Demo video ≤ 3 min, on YouTube (public or unlisted), checked signed-out.
- [ ] Writeup: the problem, the build, where AWS fits, and **the AI coding tools used**.
- [ ] Student verification completed on AWS Builder Center.
- [ ] Submitted once per team on the hackathon form **before midnight IST, Dec 20**.
