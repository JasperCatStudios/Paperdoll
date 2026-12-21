# Hand shapes (Qwen Image 2.1, one hand only)

A hand shape is the master picture again with **only one hand changed**: a fist, pointing, a peace sign, a hand
open to hold someone's hand. The animator turns each one into a picture it can swap in, so a clip can close a hand
for a hug or point while waving. The workflow
(`workflow/paperdoll-4-hand-shapes-qwen-image-2.1.json`) works like the expressions workflow: it crops around a mask you
paint over the hand, edits only that crop, and pastes it back, so the rest of the picture stays pixel for pixel.

There are two ways to say what the hand should do:

- **From words** (`paperdoll-4-hand-shapes-qwen-image-2.1.json`): one line per shape, `name: what the hand does`. It makes
  every shape in one run.
- **From a hand guide** (`paperdoll-4b-hand-shape-from-guide-qwen-image-2.1.json`): one shape at a time, matched to a
  hand depth map from [`workflow/hands/`](../workflow/hands/) (lighter is nearer). Use it when words don't give the
  pose you want. Use the `-mirrored` copy of a guide when it shows the other hand.

## Painting the mask

Paint over the whole hand **and the space the new hand needs**: a fist is smaller than an open hand, but a pointing
finger or a spread hand may reach further. Stop at the wrist; leave the sleeve and forearm out, so the hand still
meets the arm where the rig cuts it. Paint one hand per run.

## Prompt pattern (from words)

```
Change only the hand inside the mask to <label>: <hand>. The hand stays attached to the same wrist and forearm, at the same size, with exactly five fingers, correct anatomy and clean outlines. Keep the sleeve, skin colour, art style, lighting and colours exactly the same.
```

## Prompt (from a hand guide)

```
Change only the hand in image 1 so that its pose matches the hand in image 2, a depth map where lighter is nearer. The hand stays attached to the same wrist and forearm, at the same size, with exactly five fingers, correct anatomy and clean outlines. Keep the sleeve, skin colour, art style, lighting and colours exactly the same.
```

## Negative prompt

Qwen Image 2.1 runs at cfg 1 here, where the negative prompt is not used. It is kept for anyone who raises cfg.

```
extra fingers, missing fingers, fused fingers, six fingers, twisted wrist, extra hands, blurry, different art style, text, watermark
```

## Hand shapes

```
fist: a closed fist, all four fingers curled tightly into the palm, the thumb across the front of them
point: pointing with the index finger straight, the other fingers curled, the thumb folded over them
open: the hand open and relaxed, fingers together and slightly curved, palm facing the body
spread: the hand open with all five fingers spread wide, palm facing forward
peace: a peace sign, the index and middle fingers straight and spread in a V, the ring and little fingers curled, the thumb holding them
thumbs_up: a thumbs up, the thumb straight and pointing up, the four fingers curled into the palm
hold: the hand half closed as if holding someone else's hand, fingers curved, the thumb apart
wave: the hand raised flat for a wave, palm forward, fingers together and pointing up
```

## After the workflow

Files are saved as `hand-<name>_00001_.png`. In the animator, open **Rig a picture**, build the rig, then press
**Hand shape…** and pick a file: the name comes from the file name, and the animator works out which hand changed. Pick
the shape under **Hand shapes** in any key. **Download rig** puts the shapes in the rig folder.

The built-in clips use two names when a rig has them: **Wave** switches the left hand to `wave`, and **Holding hands**
switches the left hand to `hold`. A rig without them keeps its own hands.

## Checking a hand shape

- Lay the picture over the master at half opacity: only the one hand should differ.
- Five fingers, and the wrist where the old wrist was. A hand that moved off the wrist will float when the arm turns.
- If a new hand covers the body, the body under the old hand may come along with the shape: brush the master's hand
  smaller with **Fix parts with a brush**, or paint the mask tighter and run again.

## Credit

The hand guides in `workflow/hands/` are the hand depth maps of
[sd-webui-depth-lib](https://github.com/jexom/sd-webui-depth-lib) by Evgeny Chertenko (Jexom), MIT licence
(`workflow/hands/LICENSE-depth-lib.txt`), put on a black background and mirrored for the other hand.
