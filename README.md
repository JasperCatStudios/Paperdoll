# Paperdoll

Cut-out puppets for [WorldKit](https://github.com/JasperCatStudios/WorldKit)'s scene sprites in SillyTavern.

A character with a rig is drawn as a set of body parts instead of one flat picture. It breathes and sways while idle,
plays solo clips such as a wave or a dance when a reply says `[wave]` or `[dance]`, and plays hugs, holding hands and
dances with a partner when WorldKit pairs two people up with a pair tag like `[hug:Elowen]`. Its face follows the
current expression sprite. Characters without a rig, and pair actions without a clip (a kiss), show WorldKit's
pictures exactly as before.

Status: first version, **0.1.0**. The player, the rig builder and the clips are tested here in Node (see Tests); none
of it has been run inside SillyTavern or ComfyUI yet.

## How it works

1. **One master picture per character**, made with your SDXL checkpoint and the shared Paperdoll pose
   ([prompts/sdxl-base.md](prompts/sdxl-base.md), workflow 1).
2. **Expressions** made from the master with Qwen Image 2.1, changing only the face
   ([prompts/qwen-image-2.1-expressions.md](prompts/qwen-image-2.1-expressions.md), workflow 2).
3. **Body parts**: See-through cuts the master into layers and DWPose finds the joints (workflow 3); then
   `tools/build_rig.py` turns them into a `rig/` folder.
4. **Play**: copy `rig/` into the character's SillyTavern sprite folder. Paperdoll finds it and draws the puppet on
   WorldKit's stage.

Every character shares one skeleton and one set of part names ([rig/skeleton.json](rig/skeleton.json)), so every clip
works on everyone.

## Install

In SillyTavern: Extensions > Install extension > `https://github.com/JasperCatStudios/Paperdoll`. WorldKit with its
Scene module and scene sprites switched on is needed for the stage; Paperdoll does not change WorldKit.

Then open Extensions > **Paperdoll** and press **Show the demo**: a demo character ("Pip") plays every clip in a small
window, so you can see the player working before making any rigs.

## The rig folder

```
characters/Elowen/            the character's sprite folder (what WorldKit shows)
  joy-_00001_.png             expression sprites, made from the master
  ...
  rig/
    rig.json                  joints, parts, face box
    torso.png head.png ...    one picture per part, cut from the master
    face_mask.png             where the face is, for laying expressions on
    preview.png               the parts put back together (should look like the master)
```

The rig picture and the expression sprites must be the same size (832 × 1216) for faces to line up; a sprite of
another size keeps the rig's own face.

## Parts and draw order

Back to front: `wings`, `hair_back`, `tail`, `arm_L_upper`, `arm_L_lower`, `hand_L`, `leg_L`, `leg_R`, `torso`,
`head`, `face` (the expression is laid here), `hair_front`, `arm_R_upper`, `arm_R_lower`, `hand_R`. Left and right are the
character's own (as in OpenPose): facing you, their left arm is on your right. In the standard pose (turned slightly to
the right) the character's right side is the near side; a rig facing the front (`"facing": "front"`) draws both arms in
front of the body. Rigs made with the old names (`arm_near_upper`, `leg_far`...) still load.

Each hand is its own part on its own bone, turning at the wrist (`hand_R`, `hand_L` channels in a clip). Rigs from
before hands had parts keep each hand on its forearm, and `build_rig.py --no-hands` still makes those. A rig can also
have **hand shapes**: other pictures of a hand (a fist, pointing, a peace sign) that a clip key switches to with
`"hands": { "hand_R": "fist" }` (and back with `"normal"`). They come from workflow 4, which changes only one hand of
the master; the animator's **Hand shape…** turns each result into a shape. In rig.json:
`"hands": { "fist": { "hand_R": { "file": "hand_R_fist.png", "offset": [x, y] } } }`.

A master drawn in another rest pose (a T-pose, arms out) works too: Paperdoll measures how far each arm and leg is from
the standard pose and turns them there before a clip starts, so the same clips fit every rig. Add `"fit": false` to
rig.json to switch that off.

## Clips

| Clip | Plays on | Tags |
|---|---|---|
| Wave | one person | `[wave]`, `[waving]`, `[greet]` |
| Sway dance | one person, or two holding hands | `[dance]`, `[dancing]`, `[sway]`, pair `[dance:Name]` |
| Side hug | two | `[hug:Name]`, `[side_hug:Name]`, `[arm_around:Name]` |
| Big hug | two | `[big_hug:Name]`, `[bear_hug:Name]`, `[squeeze:Name]` |
| Holding hands | two | `[hold_hands:Name]`, `[handhold:Name]` |

Clips are small JSON files in [clips/](clips/). Each key sets bone turns in degrees, a body shift or lean, and how
strongly a hand reaches for a named point on the partner (`partner.shoulder_R`, `partner.waist`, `partner.hand_L`...).
Two-person clips can also change, key by key, which parts are drawn behind or over the partner: a key with
`"layers": { "arm_L_lower": "behind_partner" }` sends that arm behind the other person's back from that moment, and
`"over_partner"` brings it in front of them (a hand on their shoulder); `"normal"` puts it back. `"order": "front"`
or `"back"` on a key puts that whole person in front of or behind the other.

## The animator: make your own clips

Paperdoll's settings > **Open the animator** opens `animator.html` in a new tab. It starts with the demo character;
load your own from its sprite folder name, from a rig folder on disk, or press **Rig a picture** to rig a master
picture right there:

- Drag the joint dots onto the picture (or load the DWPose keypoints file). With **Symmetry** on, moving a joint on one
  side moves its partner on the other side. Orange dots are the character's right, green their left.
- Press **Build**. **Test the rig** (top bar) plays 13 test poses that bend every joint; **Pose sheet** shows them all at
  once, to download. Look for gaps at the shoulders, neck and hips, or a slice of one part moving with another.
- **Fix parts with a brush** colours each part; pick a part and brush pixels into it, or "Nothing" to take them out.
  The rig rebuilds when you let go.
- Optional hair layers move with the head: **Front hair** and **Back hair** take transparent pictures the size of the
  master, or **Same picture with hair** splits them off a bald master by itself (see
  [prompts/qwen-image-2.1-hair.md](prompts/qwen-image-2.1-hair.md)).
- **Hand shape…** adds a hand shape from a copy of the master where only one hand changed (workflow 4): the name comes
  from the file name (`hand-fist_00001_.png` is "fist") unless you type one.
- Ctrl+Z and Ctrl+Y undo and redo joint moves and brush strokes. **Download rig** gives a zip to unpack into the
  character's sprite folder.

Making a clip:

- Pick **One person** or **Two people**, and which person you are editing.
- Point at the body to see each part's name. Click a part and drag: an upper arm, forearm, leg, the head or the body
  turns at its joint; a hand pulls the whole arm and the elbow bends to follow; Alt+drag on a hand turns it at the
  wrist. Shift+drag moves the whole body. Every
  change goes into the key at the current time, and a new key is made when there is none. The right-hand panel shows
  every value in the key and lets you type exact numbers. Ctrl+Z undoes, Ctrl+Y (or Ctrl+Shift+Z) redoes.
- **Pose from a file…** sets the key from an OpenPose or DWPose keypoints file (workflow 3's DWPose, or the JSON the
  sd-webui openpose-editor saves): each arm, leg, the head and the body's lean point the way they point there. Pose a
  figure in any OpenPose editor, or run DWPose on a photo, and load it here.
- **Trace over a picture…** shows a picture faintly behind the character being posed, to pose over it by eye.
- **Hand shapes** (in the key panel) switches a hand to one of the rig's hand shapes from that key on.
- **Add key** stores the whole pose at the current time. Keys show as marks above the timeline; Space plays.
- **Hands reach for** sets where each hand goes (its own head, the partner's shoulder...); the "hand reaches" rows in
  each key fade that reach in and out.
- **Layers with the partner** sets, from the current key on, whether each part is behind the partner, over them or
  in its normal place, and which person is in front.
- **Send to SillyTavern** adds the clip to Paperdoll in an open SillyTavern tab (when the animator was opened from
  there). **Save clip** downloads the .json file; Paperdoll's settings > **Import a clip** adds it. Your clips are
  listed under **Your clips** and kept in SillyTavern's settings; one with the same name or tag as a built-in clip
  replaces it.

Slash commands for trying clips: `/paperdoll-play clip=wave who=Elowen`, `/paperdoll-play clip=hug who=Elowen
with=Rowan` (pairs them for a minute), `/paperdoll-stop`, `/paperdoll-status`.

## Tools

| Tool | What it does |
|---|---|
| `animator.html` | The animator (above), opened from Paperdoll's settings or any web server |
| `tools/build_rig.py` | See-through layers (or a transparent cutout) + DWPose joints → rig folder |
| `tools/make_demo.py` | Draws the demo character and builds `demo/rig/` with build_rig.py |
| `tools/render_frames.mjs` | Draws frames of a clip to a PNG with the real player code, for checking a clip by eye |
| `tools/make_workflows.py` | Writes the ComfyUI workflows from the prompts |

## Tests

```
npm test
```

Runs the posing, reaching, clip and tag tests in Node. Two more test files draw with
[@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) and run a fake WorldKit stage in jsdom; they are skipped
unless those packages are installed (`npm i -D @napi-rs/canvas jsdom`).

## Licence

AGPL-3.0, like WorldKit.

## Credits

Ideas and files from other MIT-licensed projects:

- [sd-webui-depth-lib](https://github.com/jexom/sd-webui-depth-lib) by Evgeny Chertenko (Jexom): the hand depth maps in
  `workflow/hands/`, used as guides for hand shapes (MIT, see `workflow/hands/LICENSE-depth-lib.txt`).
- [openpose-editor](https://github.com/fkunn1326/openpose-editor) by Fkunn1326: the idea of setting a pose from a
  keypoints file and posing over a background picture; the animator reads the JSON it saves.
- [sd-webui-3d-open-pose-editor](https://github.com/nonnonstop/sd-webui-3d-open-pose-editor): the idea of hands as
  their own bones with their own depth guides.
- [kirie](https://github.com/Francesco149/kirie): the idea of checking a rig in many test poses (the rig test).

No code was copied from these projects.
