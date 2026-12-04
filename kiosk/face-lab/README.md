# Face lab

A temporary page for trying face recognition on your own camera before the real kiosk is built.
Faces are turned into numbers (face templates) and kept in this browser only. Nothing is sent to the server, no photos are stored.

## Run it

```
cd kiosk/face-lab
npm install            # once: the model runner
npm run models         # once: downloads 3 open-licence models (about 300 MB, git-ignored)
npm start              # then open http://localhost:5190
```

For a phone on the same Wi-Fi the camera needs https: start with
`FACE_LAB_CERT=<cert.pem> FACE_LAB_KEY=<key.pem> npm start` (the app's dev certificate in `app/.certs/` works) and open `https://<Mac>.local:5190`.

## Models (all free to use commercially)

| Job | Model | Licence | Size |
|---|---|---|---|
| Find the face and 5 landmarks | YuNet | MIT | 0.2 MB |
| Face template, light | SFace | Apache-2.0 | 37 MB |
| Face template, heavier and more accurate | AuraFace (glintr100) | Apache-2.0 | 261 MB |

InsightFace `buffalo_*` and EdgeFace weights are free to download but not licensed for commercial use: do not add them.

## How to test properly

1. Register 3 or more people (Register tab). It warns when a new face looks like someone already registered.
2. On the Test tab, pick who is really in front of the camera and press Log this attempt, or Log 20 attempts.
3. Try: different light, glasses on and off, a side angle, a stranger, and a photo or screen of a registered person.
4. Results tab: wrong-person marks must be 0. It shows the lowest score for the right person and the highest for anyone else, so you can place the threshold between them.

Not in this page yet: liveness (a photo on a phone may be accepted; log it as "A photo or a screen" and it will count), the server, consent records.

## Code checks

`npm test` (rules and maths, no camera). `node test/realfaces.mjs <folder of .jpg>` prints detection and same/different-person scores.
`node test/fakecam.mjs <portraits> <out>` makes looping fake-webcam files for a scripted browser run.
