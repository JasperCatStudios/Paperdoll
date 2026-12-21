# Prompts

The words for the two picture steps. The ComfyUI workflows in `../workflow/` already contain them; these files are the
source (`tools/make_workflows.py` copies them in) and the place to read why each word is there.

| File | Step | Model |
|---|---|---|
| [sdxl-base.md](sdxl-base.md) | 1. The neutral master picture, in the shared pose | Your SDXL checkpoint + an SDXL OpenPose ControlNet |
| [qwen-image-2.1-expressions.md](qwen-image-2.1-expressions.md) | 2. Every other expression, changing only the face | Qwen Image 2.1 |
| [qwen-image-2.1-hands.md](qwen-image-2.1-hands.md) | Optional: hand shapes (a fist, pointing...) that clips can switch to | Qwen Image 2.1 |
| [qwen-image-2.1-hair.md](qwen-image-2.1-hair.md) | Optional: a bald master and its hair, so long hair moves with the head | Qwen Image 2.1 |

Step 3 (cutting the master into body parts) needs no prompt: See-through and DWPose read the picture itself.
