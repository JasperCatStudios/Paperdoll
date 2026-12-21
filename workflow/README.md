# ComfyUI workflows

Three workflows take a character from nothing to a Paperdoll rig, and a fourth makes extra hand shapes. Drag a `.json` file onto ComfyUI to load it; each
one has a **Read me** note with its steps.

| Workflow | What it makes | Nodes from |
|---|---|---|
| [paperdoll-1-master-sdxl-openpose.json](paperdoll-1-master-sdxl-openpose.json) | The neutral master picture, 832 × 1216, in the shared pose | ComfyUI core, comfyui_controlnet_aux (DWPose check) |
| [paperdoll-2-expressions-qwen-image-2.1.json](paperdoll-2-expressions-qwen-image-2.1.json) | Every expression from the master, changing only the masked face | ComfyUI core (Qwen Image 2.1, text), ComfyUI-Easy-Use (`easy promptLine`), ComfyUI-Inpaint-CropAndStitch |
| [paperdoll-3-parts-seethrough-dwpose.json](paperdoll-3-parts-seethrough-dwpose.json) | The joints, a background-free cutout, and See-through's layers, for `tools/build_rig.py` | comfyui_controlnet_aux, ComfyUI-RMBG, ComfyUI-See-through |
| [paperdoll-4-hand-shapes-qwen-image-2.1.json](paperdoll-4-hand-shapes-qwen-image-2.1.json) | Hand shapes (fist, point, peace...) from the master, changing only the masked hand, from a list of words | ComfyUI core (Qwen Image 2.1), ComfyUI-Easy-Use (`easy promptLine`), ComfyUI-Inpaint-CropAndStitch |
| [paperdoll-4b-hand-shape-from-guide-qwen-image-2.1.json](paperdoll-4b-hand-shape-from-guide-qwen-image-2.1.json) | One hand shape matched to a hand depth map from [`hands/`](hands/) | ComfyUI core (Qwen Image 2.1), ComfyUI-Inpaint-CropAndStitch |

Every node pack above except **ComfyUI-See-through** is installed by ComfyUI-Easy-Install (Pixaroma Community
Edition). See-through installs from ComfyUI-Manager (jtydhr88/ComfyUI-See-through). Without it, bypass that group in
workflow 3 and build the rig in quick mode.

## Pose files

[`poses/`](poses/) holds the shared pose in OpenPose style, for the ControlNet in workflow 1:

- `paperdoll-pose-three-quarter-right-832x1216.png`: the standard pose, turned slightly to the right. Use it for
  everyone who might hug, hold hands or dance with someone.
- `paperdoll-pose-front-832x1216.png`: square to the viewer, for characters who only ever stand alone.
- `paperdoll-pose-front-hands-832x1216.png` and `paperdoll-pose-three-quarter-right-hands-832x1216.png`: the same
  poses with relaxed open hands drawn the way DWPose draws hand keypoints, so an OpenPose ControlNet that reads hands
  (xinsir's SDXL OpenPose) also guides the fingers. If a checkpoint gives worse hands with them, go back to the plain files.
  `tools/make_hand_poses.py` draws them.
- `paperdoll-pose-keypoints.json`: the joint positions drawn in the files, in pixels (and the hand points under `hands`).

Copy the PNGs into `ComfyUI/input/` to pick them in the Load Image node.

## Hand guides

[`hands/`](hands/) holds 31 hand depth maps (lighter is nearer) and a mirrored copy of each, for workflow 4b. They are
from [sd-webui-depth-lib](https://github.com/jexom/sd-webui-depth-lib) by Evgeny Chertenko (Jexom), MIT licence
(`hands/LICENSE-depth-lib.txt`), put on a black background. Copy the folder into `ComfyUI/input/` to pick them in the
**Hand guide** node. The prompts and steps are in [prompts/qwen-image-2.1-hands.md](../prompts/qwen-image-2.1-hands.md).

## After the workflows

```
python tools/build_rig.py --layers <ComfyUI>/output/paperdoll_..._layers.json \
    --pose <ComfyUI>/output/Paperdoll/parts/pose_00001.json \
    --master Elowen-master.png --out Elowen/rig --name Elowen
```

Run it with ComfyUI's own Python (it has Pillow and NumPy), for example `python_embeded\python.exe` in a portable
install. Then copy `Elowen/rig/` into the character's SillyTavern sprite folder, next to the expression sprites:
`SillyTavern/data/default-user/characters/Elowen/rig/rig.json`.

## How these were made, and what is untested

The JSON files are written by `tools/make_workflows.py`. Node names, inputs and widget orders were checked against
each node pack's source code as of December 2026, and the Qwen Image 2.1 settings follow ComfyUI's own Qwen Image 2.1
edit template (int8 model files, cfg 1, euler / simple, 25 steps). The See-through nodes follow that pack's own
`seethrough-basic.json`.

None of the three has been run in ComfyUI yet. The Pixaroma workflow downloads could not be reached from where these
were built, so they are not based on a Pixaroma file; if you drop a Pixaroma workflow you like into the project, the
Paperdoll steps can be moved onto it.
