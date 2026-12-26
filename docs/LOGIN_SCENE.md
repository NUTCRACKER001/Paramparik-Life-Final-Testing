# The sign-in scene

A traditional bullock-driven ghani at sunrise, drawn live in 3D behind the admin sign-in card. It is decoration: the forms in `admin/auth.js` work exactly the same if it never loads.

## Switching it off

**Settings → Sign-in page → Login Introduction Animation.** The switch saves as soon as it is pressed and applies to everyone who opens the portal. It needs the same permission as other business settings, and each change is kept in the settings history.

- **Off:** the sign-in page shows a still picture of the same yard. No 3D code, model or texture is downloaded.
- **On:** the full opening plays every time the sign-in page is opened, then the live scene carries on behind the card. Anyone can end the opening with **Skip to sign in** or by starting to type.

The setting is `login_intro` in `server/settings.js`, stored in the portal's settings table. The sign-in page learns it from `loginIntro` in `/api/admin/auth/state`. The browser keeps a copy of the choice in case the server can't be asked, and nothing else.

## How it fits together

| Part | File | What it does |
|---|---|---|
| LoginInteraction | `admin/login-stage.js` | Loads the scene, plays the opening, shows or hides the card, sends the farmer over after a quiet spell, falls back to the still picture |
| Stage | `admin/ghani/stage.js` | Builds everything, runs one loop, watches the frame rate, frees all memory on leaving |
| Story | `admin/ghani/story.js` | The one shared state: bullock → press → oil → pot → drum → bottle, and the farmer's jobs in between |
| TraditionalEnvironment | `admin/ghani/environment.js` | Hut, trees, grass, earth, sunlight, haze, dust |
| GhaniMachine | `admin/ghani/ghani.js` | The press. It has no clock of its own: it turns only by the bullock's angle |
| BullockCharacter | `admin/ghani/bullock.js` | Pose read from distance walked, plus breath, ears, tail, chewing |
| FarmerCharacter | `admin/ghani/farmer.js` | Walks, reaches, bends and holds, solved live from what he is doing |
| SeedSystem | `admin/ghani/seeds.js` | Groundnut kernels (instanced), falling and being pressed |
| OilExtraction, CollectionVessel | `admin/ghani/oil.js` | Oil thread, film on the outlet, pot, ripples |
| ParamparikBottle | `admin/ghani/bottle.js` | The one-litre bottle, measured from the product photo |
| CinematicCamera | `admin/ghani/camera.js` | The opening as one continuous move, then the framing beside the card |
| Lens | `admin/ghani/lens.js` | Soft focus, glow, colour |

three.js is bundled in `admin/ghani/vendor/three.js`, so nothing is loaded from another site and the security policy did not change.

## One state at a time

`story.js` holds a single state. Only the changes listed here are allowed, and only one routine ever moves the farmer. Every state begins and ends with him upright and standing still, his hands empty or on the basket.

| State | What happens | Next |
|---|---|---|
| `IDLE` | Looks at what needs doing. The only place a reminder can start | Any job |
| `PREPARING_SEEDS` | Scoops groundnuts from the sack into the basket on its stool, then lifts it | `LOADING_PRESS` |
| `LOADING_PRESS` | Waits for the bullock to stand, throws in handfuls, tips in the rest | `PRESSING` |
| `PRESSING` | Steps clear and sends the bullock on | `EXTRACTING_OIL` |
| `EXTRACTING_OIL` | Watches until oil reaches the pot | `RETURNING_TO_IDLE` |
| `COLLECTING_OIL` | Checks the pot, lifts it in both hands, empties it into the brass drum, puts it back | `PRESSING` |
| `HANDLING_BOTTLE` | One of: fill, cap and set on the table, move the oldest to the crate, fetch an empty | `RETURNING_TO_IDLE` |
| `LOGIN_REMINDER` | Looks at the card, then at you, walks over, gestures, goes back | `RETURNING_TO_IDLE` |
| `RETURNING_TO_IDLE` | Lets go of everything and comes to rest | `IDLE` |

The next job follows from how things stand: a full pot, a hungry press, an empty bottle. There is no fixed loop, so there is no point where it restarts.

## Hands

- He is told what to touch, not where to put his hand. His back, knees, side and shoulders are worked out on every frame so that both hands can reach.
- An object moves only while a hand is holding it, and a hand only holds it after touching it. If he can't reach, `story.faults` records it and the tests fail.
- How far his fingers close is calculated from the radius of what he holds, so they wrap round it and don't sink in.
- There are always the same four bottles. They move between the tap, the table and the crate.

## The opening (31 seconds, no cuts, ended by the button or by starting to type)

| Seconds | Camera | What happens |
|---|---|---|
| 0–4.6 | Slow move in across the yard | The farmer brings a basket of groundnuts; the bullock stops |
| 4.6–11.5 | Close by the press | A handful first, then the rest from the basket |
| 11.5–16 | Round the machine | The bullock sets off; pole, pestle and load beam turn with it |
| 16–20 | Close on the outlet | Oil runs into the brass pot |
| 20–27 | The filling bench | The Paramparik bottle fills |
| 27–31 | Back to the wide view | The card settles in and work carries on |

## Rules it keeps

- While the opening loads, the still picture and a progress line are shown. If it hasn't arrived after 20 seconds, or nothing has arrived for 6, the card appears without it.
- **Skip to sign in**, or starting to type, shows the card at once, and that first letter goes into the email box. A stray click or a page reload doesn't end the opening.
- The reminder (“Login kar lo yaar! 😊”) comes after 24, then 75, then 180 seconds without a touch, three times at most, once he has finished the job in hand. Never while the form is partly filled in, something is being sent, or a message is showing. Any key, click or movement sends the bubble away.
- It never stores or sends what is typed. It only checks whether the boxes are empty. The browser remembers one thing: whether the animation is switched on.
- Reduced motion, data saver, no graphics chip, a missing file or a very slow device all lead to the still picture and a working card.

## Budget

| | Limit | Now |
|---|---|---|
| Scene files | 9.5 MB (tested) | about 9.3 MB, fetched after the card is usable, then kept by the browser for a week. Nothing when switched off |
| 3D library | 750 KB (tested) | 683 KB, 174 KB compressed |
| Triangles per frame, shadows included | 1.1 million on a strong computer | 1.06 million; 0.48 to 0.77 million on phones and weak laptops |
| Draw calls | 200 | 173 |

Quality steps down by itself (sharpness, soft focus, grass, sharpness again). Below about 20 frames a second the still picture takes over.

## What the models are, honestly

| Model | Origin | Quality |
|---|---|---|
| Ghani, hut, yard, vessels, basket | Made for this scene from the reference drawing | Finished |
| Bullock | A licensed rigged bull (CC BY 4.0, credit required), reshaped into an Indian draught bullock | Good. Coat is painted, not real hair |
| Farmer | Public-domain human model, with clothes draped by cloth simulation | Good at the distances used. He blinks, smiles and speaks; the folds in his clothes follow his body and do not swing freely |
| Trees | Real 3D trees rendered to cards | Good from the front, not for walking round |
| Bottle label | Unrolled from the 640-pixel product photo | Readable, slightly soft in the close-up |

### If you want film quality: what to commission

1. **Farmer.** Indian man of 45–55, lean, about 1.70 m. White or cream kurta, dhoti, turban, cotton shoulder cloth. At most 60,000 triangles, 2K colour, normal and roughness maps. Same bone names as `farmer.glb`, all bones upright at rest. Facial shapes called `Smile`, `Blink` and `Talk`.
2. **Bullock.** White or light-grey Indian draught breed with hump, dewlap and upright horns. At most 50,000 triangles plus hair cards. Same bone names as `bullock.glb`, with clips called `Circle` (48 frames, planted on a 2.35 m circle, 15 strides a lap) and `Stand`.
3. **Label artwork.** The print file (PDF or 2048 px wide), to replace `label.jpg`. This is the cheapest improvement and the most visible one.

A new model with the same names drops in without code changes.

## Rebuilding the models

The Blender scripts are in `tools/login-scene/`. Set `SCENE_WORK` (a work folder with the downloads in `dl/` and an empty `out/`) and `SCENE_REPO` (this project), then run, for example:

```bash
blender -b -P tools/login-scene/ghani.py
```

Order for the farmer: `man1.py`, `man2.py`, `man3.py`. Then make the files smaller with `node tools/login-scene/pack.mjs <out folder> admin/ghani/assets`. Sources and licences are in `admin/ghani/CREDITS.txt`. The vinish.dev credit must stay on the page while the bullock is used.

## Tests

`npm test` includes `test/login-scene.test.js`. It runs ten simulated minutes without a browser and checks every frame: planted feet and hooves, no jumps, no collisions, machine and bullock in step, palms on whatever is carried and never inside a bottle, only allowed changes of state, every bottle filling from empty to full. `test/business.test.js` covers the switch.
