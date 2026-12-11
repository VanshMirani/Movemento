# Movemento

Movemento helps people follow hands-on demonstrations when the camera view is hard to see. Describe a video, listen to the actions, and keep a timestamped recap you can revisit or share.

## What you can do

- Follow a narrated knot-tying tutorial with clickable steps, captions, and keyboard playback controls.
- Upload a short MP4 or WebM, request a description of visible actions, and read or listen to the result.
- Track pose, hands, and face in the browser. Mark moments, record clips, or start an optional Auto Describe session.
- Save text recaps locally, search or edit them, and export them as Markdown or JSON.
- Explore the animated landing page. Its splash and 3D scenes respect reduced-motion settings.

## Run locally

Use **Node.js 24** for the same setup as the development checks, or Node.js 22.13 or newer on the 22.x line. The local database uses `node:sqlite`. [Node.js SQLite documentation](https://nodejs.org/api/sqlite.html#sqlite)

Clone the repository and set up Movemento:

```sh
git clone https://github.com/VanshMirani/Movemento.git
cd Movemento
npm ci
npm run prepare:pose
npm run db:migrate
```

The asset preparation script downloads the verified MediaPipe models and copies the pinned package’s WebAssembly files. Run it after a fresh clone. Git ignores the generated MediaPipe files, and setup downloads any missing or invalid model. The database is also migrated automatically when the API starts.

Run `npm run api` in one terminal and `npm run dev` in another. Open [the local Vite site](http://localhost:5173). For a production build served on your Mac, run `npm run build`, then start or restart `npm run api` and open [the local Express site](http://localhost:3001).

| Page | Local development URL | What to try |
| --- | --- | --- |
| Home | [`/`](http://localhost:5173/) | Splash screen, 3D scenes, and links to the demo |
| Tutorial | [`/tutorial`](http://localhost:5173/tutorial) | Keyboard playback and narrated visual steps |
| Describe a video | [`/describe-video`](http://localhost:5173/describe-video) | Upload a clip and read its AI description aloud |
| Workspace | [`/workspace`](http://localhost:5173/workspace) | Local camera tracking and timestamped recaps |
| Saved recaps | [`/sessions`](http://localhost:5173/sessions) | Search, edit, or export a saved recap |
| Sample recap | [`/sample`](http://localhost:5173/sample) | Try a prepared recap without camera access |

The tutorial, sample recap, and local camera tracking work without a Gemini key. The local API stores recaps. [Configure Google Gemini](#configure-google-gemini) to enable descriptions of your own clips.

## From demonstration to recap

1. Open **Sample recap** to see a prepared tabletop stand recap. No camera permission is needed.
2. Open **Workspace**. Enter a title, start the camera, and mark a moment during a short demonstration.
3. If Gemini is configured, record and describe a selected clip. Add a note or correction to the AI result. The timeline retains the original text, capture time, source, and uncertainty.
4. Select **Save recap** and **Open saved recap**. Reload it, search for its title under **Sessions**, and try the print view and Markdown or JSON exports.
5. Use **Delete recap** in the saved session to remove the saved text. Save before leaving a live workspace. Navigating away stops the camera and any automatic captures.

## Video tutorial

Open **Tutorial** from the home page or **Sessions** for a short figure-eight knot demonstration. Select **Play with narration** to hear each visual action. The video pauses while a step is spoken. **Pause tutorial** stops both playback and speech. You can also turn narration off, select a timestamp, or use **Read current step**. The written steps are available to screen readers and the video has an English captions track. The walkthrough and captions were prepared for Movemento.

The locally served 480p video is [Figure-eight knot](https://commons.wikimedia.org/wiki/File:Figure-eight_knot.webm) by Matemateca (IME/USP) / Rodrigo Tetsuo Argenton, licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The video is Wikimedia Commons’ published transcode. The caption file is separate from the video.

## Describe a video from your device

Open **Describe a video** and choose a short MP4 or WebM file up to 10 MiB. The preview is optional. Choose **Describe video** to send the selected file to the existing Google Gemini analysis endpoint. The result describes visible actions in order and separates uncertain details. Select **Read description aloud** or opt in to automatic reading when the result arrives. You can stop the reading at any time. The page announces upload progress and errors for screen-reader users.

Movemento holds the selection and description in the open page and releases them when the file is removed, replaced, or the page is closed. The local server does not add your upload to saved recaps. Only share footage you are comfortable sending to Google.

## Accessibility

The narrated tutorial can pause for each spoken action, and it offers written steps and captions. Use **Tab** to reach **Skip to content**, then the playback controls. On **Describe a video**, use **Space** to open the file chooser from **Choose a video**. After a description succeeds, focus moves to its heading when focus was still on the submit controls. Press **Tab** to reach **Read description aloud**. Spoken playback uses your browser’s speech synthesis.

## Local data and privacy

Recaps are saved through the Express API to `server/data/movemento.sqlite`. The server migrates the database automatically on startup. Use `MOVEMENTO_DB_PATH` in the ignored server environment file to choose another path. The database stores titles, session notes, timestamps, timeline text, sources, and corrections. Recorded clips stay in browser memory until deleted, replaced, or the page closes. Selecting a file previews it locally. **Describe video**, manual clip analysis, and an explicitly started Auto Describe session send designated clips to Google Gemini. Keep `server/.env` and the local SQLite database out of version control. [Gemini API terms and data-use policy](https://ai.google.dev/gemini-api/terms)

Saved recaps belong to the browser profile and hostname that created them. Use the same host spelling across visits and export before clearing its site data. This local edition uses a browser workspace cookie and has no shared accounts. Session access is checked by the server. The live recap draft holds the latest 200 timeline entries. The separate activity history still holds the latest 50 local detection events.

## Record and describe a clip

Start the live camera, select **Record clip**, and review the video in **Describe this clip**. Recording stops after about six seconds, or you can select **Stop recording** to keep a shorter clip. Movemento captures the camera video track and retains one WebM or MP4 clip of up to 10 MiB in browser memory. **Record again** replaces it and **Delete clip** clears it. Recording and review work with Vite alone.

### Configure Google Gemini

On a fresh checkout, copy [server/.env.example](server/.env.example) to `server/.env` if that file is absent. Set your Gemini Developer API key and model in that ignored file.

```dotenv
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_VIDEO_FPS=4
```

[Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) is a documented video-input model with structured output. Choose a documented video-input model available to your account. The first analysis checks whether the configured account can access the model. Start or restart the loopback Express server from the app folder after updating the file.

```sh
npm run api
```

Keep `npm run dev` running. Vite forwards `/api` to the service on `127.0.0.1:3001`. Use **Check setup** in Workspace or **Check connection** on Describe a video after starting or reconfiguring the server. **Describe this clip** sends the selected video to Google through the Gemini Developer API as [inline video](https://aistudio.google.com/docs/video-understanding#inline-video). The four-frames-per-second setting is a starting experiment. Fast or obscured movements may be missed.

The **AI clip description** is displayed separately from detector history. **Read aloud** uses the voice selected in Movemento. **Delete clip** clears the local selection and result. Google handles clips already submitted according to its [Gemini API terms and data-use policy](https://ai.google.dev/gemini-api/terms).

### Validate with a configured account

Use a short staged clip for each case. Review it before selecting **Describe this clip**, then compare the description to what is visible.

1. Pick up an identifiable object and put it down.
2. Perform two distinct actions in sequence and check their order.
3. Stay still and check that the description reflects the lack of motion.
4. Show an empty scene and check whether the response describes the scene accurately.
5. Partially obscure an action and check that the description acknowledges the limitation.

The automated server and browser checks use mocked provider responses. A configured account and an explicit request with a test recording are needed to verify real video understanding.

## Auto Describe

Find **Auto Describe** immediately below **Describe this clip**. Start the camera and confirm the manual clip section reports that Gemini is configured. Choose a **Capture mode** and select **Start Auto Describe** to authorize uploads without individual review. Automatic mode starts off, and every session requires an explicit Start. Stop the current session before changing modes.

- **Timed** records a six-second video-only clip, submits it, then waits for the result. Recording starts are at least 20 seconds apart.
- **When movement happens** records consecutive six-second video-only clips and checks a small raw-camera image for possible movement about four times a second. It starts with a short baseline period and looks for sustained changes. The latest completed clip and at most one pending candidate can stay in local memory. An additional clip may be in analysis while recording continues. Only complete qualifying clips are eligible for upload. One cloud request can be active and submissions are at least 20 seconds apart.

In movement mode, a newer qualifying clip replaces the pending candidate. A candidate expires 30 seconds after its capture ends. **Skipped candidates** counts qualifying clips displaced or expired before submission. Only frame differences observed within a clip count toward its motion summary. Small gaps can occur while the recorder restarts, and a movement crossing a boundary can be split between clips. Camera movement, shadows and uneven lighting can still trigger a selection. Slow or subtle actions can be missed. The settings live in [autoDescribeConfig.js](src/autoDescribeConfig.js) and [clipMotion.js](src/clipMotion.js).

Both modes allow up to five submitted analyses per session. Failed or timed-out submissions count and stop the session. The settings are starting limits. Actual charges depend on the Google account and model. See the [Gemini API terms and data-use policy](https://ai.google.dev/gemini-api/terms).

The panel shows the current stage, any scheduled countdown, and the submitted count. The latest ten timestamped AI descriptions stay in page memory, separate from detector history. Your selected manual clip stays available for review. Manual recording and analysis become available again after the automatic session ends.

**Stop Auto Describe** discards unfinished captures and unsubmitted videos, aborts the active browser request, and leaves the camera and local tracking running. Stopping or losing the camera, hiding the page, or reloading the feature also ends the session. A browser abort can still leave processing or charges at Google. The server reserves its analysis slot until the provider call settles or its deadline expires.

For speech, enable **Speak new activities** and **Voice announcements**. Both modes use the selected voice and the same bounded audio queue. The comparison of ordered observations can suppress similar descriptions, with speech limited to once every 12 seconds. Movement results older than 30 seconds at arrival stay in text history and skip narration. Announcements describe the selected clip as past footage. Descriptions and uncertainty remain available in the panel.

### Test an automatic session

1. Prepare a manual clip and keep it selected. Start **When movement happens** and verify you can still play the manual clip. Confirm its recording and analysis buttons and the mode selector are disabled.
2. Keep the camera on a stationary scene for two clip lengths. Move a visible object across the frame for a few seconds, including near a recording boundary. Watch for a submission and check the capture time. Move again during analysis or cooldown and wait for a later eligible upload. Test a camera bump and a lighting change to see how those conditions affect selection.
3. Stop during a capture, then restart and stop during analysis. Verify that the live preview continues and there is no late result. Switch tabs or stop the camera during a session and check that another explicit Start is required.
4. Switch to **Timed** and verify its regular schedule. To verify the real five-submission cap, allow one session to finish with staged movements and your configured Google account. The automated tests use mocked responses.

## Supported observations

| Observation | Initial detection rule |
| --- | --- |
| Waving | The raised wrist must move laterally across three qualifying strokes, with two reversals, in a rolling two-second window. The detector uses the wrist relative to its shoulder and normalizes distances by shoulder width. |
| Left hand, right hand, or both hands raised | Both shoulders establish scale. Each wrist is evaluated independently and can confirm a raise after 500 ms even while the other wrist is out of frame. Both requires two confirmed raised wrists. The entry height is 0.12 shoulder widths above the shoulder and the hold height is 0.035. |
| Arms extended sideways | Both shoulders, elbows, and wrists must be visible. Each arm must reach outward along the shoulder axis, stay close to that axis, and have a reasonably straight elbow. The entry test requires 0.95 shoulder spans of outward wrist reach for 500 ms. Elbow and wrist alignment use shallow reach-relative slopes with small minimum offset tolerances. The hold thresholds are looser. |

Settings live in [postureConfig.js](src/postureConfig.js) and [waveConfig.js](src/waveConfig.js). These are starting heuristics for validation with a physical camera. Left and right are the person's anatomical sides even when the preview is mirrored.

### How episodes work

- Raised-hand combinations settle together. Two wrists beginning to rise within 500 ms can produce one **Both hands raised** event. An arm must be visibly below its shoulder for 300 ms to re-arm its announcement. After Both, hiding one wrist may change the display to the still-visible raised hand without logging or speaking another event.
- Duplicate observations do not add evidence. Gaps longer than 320 ms reset incomplete posture holds. A missing wrist is unknown and clears only that arm’s evidence. A still-raised hand remains part of the same announcement episode after reacquisition. Sideways extension re-arms after 700 ms without accepted extension. Stopping the camera resets both detectors.
- Waving and posture are evaluated independently. The live action can say **Waving** while the posture says **Left hand raised**. Raised-hand speech waits briefly for the wave decision. When a wave is active, it takes speech priority and the confirmed raised posture can still be recorded in history. If a near-horizontal reach passes both posture rules, **Arms extended sideways** takes precedence as the more specific posture.

### Known limitations

These rules use 2D landmark estimates and work best with one person mostly facing the camera. Side-on views, foreshortened arms, partial occlusion, and wrists clipped by the frame can make a posture unknown or prevent confirmation. Repeated wrist movements similar to waving can trigger the wave rule. Landmark visibility is used to gate measurements. The app reports confirmed observations without an accuracy score.

## Verify on a Mac

1. Start the camera while seated, then repeat while standing and at two distances. Keep both shoulders, elbows, and wrists in frame.
2. Raise the anatomical left hand, the right hand, then both almost together. Verify that the mirrored view preserves the anatomical labels. Hold a posture for ten seconds and check that it produces one event. Lower both wrists briefly before trying it again.
3. Raise either hand with the opposite wrist outside the frame. Then raise both and briefly cover one wrist. Check that a visible single raise is recognized and that covering or uncovering a still-raised wrist after Both adds no second event.
4. Extend both arms sideways, allowing a slight natural slope. Hold the pose, then bend your elbows or cross your arms and confirm the sideways status clears.
5. Enable voice announcements and wave with a raised hand. Check that the wave takes speech priority. Try the sideways posture separately to hear its announcement.
6. Stop and restart the camera. Check that history persists and a freshly confirmed posture can be logged again.

For development diagnostics, start Vite and append `?recognitionDebug=1` to the local URL. In the browser console, look for **Movemento recognition** messages at the Debug or Verbose level. Each snapshot shows which detectors ran, landmark availability, candidate and confirmation states, the limiting condition, and separate event-history and speech decisions. Repeated snapshots are filtered and rate-limited. Production builds leave this console output off.

## Checks

```sh
npm test
npm run lint
npm run build
```

Automated provider tests use mocked Gemini responses. For a manual check, try keyboard navigation through the tutorial and upload flow and compare a Gemini result for a staged recording with the visible actions.

## Third-party assets

The MediaPipe preparation script obtains the pose, hand, and face models from Google and copies the license and notices from the locked `@mediapipe/tasks-vision` package. For the locally hosted tutorial video’s author and license, see [Video tutorial](#video-tutorial).
