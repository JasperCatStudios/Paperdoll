# Step 1: the neutral master picture (SDXL + OpenPose)

Every character starts from one full-body, neutral picture in the shared Paperdoll pose. The rig and every expression
are made from it, so this is the picture to get right. Workflow: `workflow/paperdoll-1-master-sdxl-openpose.json`.

## Settings

| Setting | Use | Why |
|---|---|---|
| Size | 832 × 1216, the same for everyone | Joints land in the same places on every character |
| Pose | `workflow/poses/paperdoll-pose-three-quarter-right-832x1216.png` | Facing right matches WorldKit's default; the partner on the right is mirrored |
| Front pose | `paperdoll-pose-front-832x1216.png`, for characters who only ever stand alone | Same joints, square to the viewer |
| Framing | Whole body, centred, top of the hair about 70 px from the top, feet about 1110 px down | Nothing cut off, room for tall hair |
| Background | Flat light grey, no floor shadow | The body-part step does not rebuild backgrounds |
| Expression | Neutral, mouth closed, eyes open | Step 2 changes only the face |
| ControlNet | An SDXL OpenPose model, e.g. xinsir/controlnet-openpose-sdxl-1.0 (Apache-2.0), strength 0.8 to 1.0 | Lower it if the art turns stiff |
| Seed | Note it with the character | So you can make the same master again |

Put the character's own description (and LoRA trigger words) first, then the pose words.

## Pose words

```
full body, standing, a-pose, arms relaxed slightly away from the body, open hands, legs slightly apart, feet flat, body turned slightly to the right, looking at viewer, neutral expression, mouth closed, hair behind the shoulders, plain light grey background, simple background, even lighting
```

## Negative prompt

```
crossed arms, hands on hips, hands in pockets, arms behind back, holding object, weapon, bag, cape, cloak, shawl, hair over arms, hair over shoulders, sitting, dynamic pose, from side, from behind, cropped, close-up, out of frame, floor shadow, motion blur, extra arms, extra hands, lowres, blurry, watermark, text
```

## Check the picture before step 2

- Both arms stand clear of the body, with a gap under each armpit and beside each hand.
- Hair falls behind the shoulders, not over the arms or chest.
- No cape, shawl or wide sleeve hangs across the body.
- The top of the hair and both feet are inside the picture.
- The DWPose check in the workflow shows a skeleton close to the pose file.

Arms crossed over the chest, or hair over the arms, leave the cutting step guessing what is underneath. If a picture
fails the checklist, try another seed before moving on.

## Characters with tails, wings or long side ponytails

Keep them, but check the parts after step 3: See-through has layers for tails and wings, and puts side ponytails in
the back hair. Long hair that falls over the shoulders moves best on its own layer: see
[qwen-image-2.1-hair.md](qwen-image-2.1-hair.md) for a bald master with separate hair. A big prop (a sword on the back) is best left out of the master; a held prop is not supported yet.
