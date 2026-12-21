#!/usr/bin/env python3
"""
Writes Paperdoll's ComfyUI workflows (workflow/*.json) from the node lists below.

Every node type, input name and widget order here was checked against the source of the node pack that provides it
(December 2026): ComfyUI core, comfyui_controlnet_aux, ComfyUI-Easy-Use, ComfyUI-Inpaint-CropAndStitch, ComfyUI-RMBG
and ComfyUI-See-through. All but See-through are installed by ComfyUI-Easy-Install (Pixaroma Community Edition).

    python tools/make_workflows.py
"""

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'workflow')
PROMPTS = os.path.join(ROOT, 'prompts')


def read_prompt(name):
    """The text between the ``` fences of a prompts/*.md section."""
    with open(os.path.join(PROMPTS, name), encoding='utf-8') as f:
        text = f.read()
    return text


def block(text, heading):
    start = text.index(heading)
    a = text.index('```', start) + 3
    a = text.index('\n', a) + 1
    b = text.index('```', a)
    return text[a:b].strip()


class Graph:
    def __init__(self, title):
        self.title = title
        self.nodes = []
        self.links = []
        self.groups = []

    def node(self, type_, pos, size, widgets=None, inputs=(), outputs=(), title=None, mode=0, color=None, props=None):
        nid = len(self.nodes) + 1
        n = {
            'id': nid, 'type': type_, 'pos': list(pos), 'size': list(size), 'flags': {}, 'order': nid - 1, 'mode': mode,
            'inputs': [dict(i) for i in inputs],
            'outputs': [{'name': o[0], 'type': o[1], 'links': []} for o in outputs],
            'properties': {'Node name for S&R': type_, **(props or {})},
        }
        for i in n['inputs']:
            i.setdefault('link', None)
        if widgets is not None:
            n['widgets_values'] = widgets
        if title:
            n['title'] = title
        if color:
            n['color'], n['bgcolor'] = color
        self.nodes.append(n)
        return nid

    def link(self, src, out_slot, dst, in_name):
        s = self.nodes[src - 1]
        d = self.nodes[dst - 1]
        slot = next(i for i, x in enumerate(d['inputs']) if x['name'] == in_name)
        typ = s['outputs'][out_slot]['type']
        lid = len(self.links) + 1
        self.links.append([lid, src, out_slot, dst, slot, typ])
        s['outputs'][out_slot]['links'].append(lid)
        d['inputs'][slot]['link'] = lid

    def note(self, pos, size, text, title='Read me'):
        return self.node('MarkdownNote', pos, size, [text], title=title, color=('#432', '#653'))

    def group(self, title, box, color='#3f789e'):
        self.groups.append({'title': title, 'bounding': list(box), 'color': color, 'font_size': 24, 'flags': {}})

    def save(self, filename):
        for n in self.nodes:
            for o in n['outputs']:
                if not o['links']:
                    o['links'] = None
        data = {
            'last_node_id': len(self.nodes), 'last_link_id': len(self.links), 'nodes': self.nodes, 'links': self.links,
            'groups': self.groups, 'config': {}, 'extra': {'ds': {'scale': 0.75, 'offset': [40, 40]}, 'paperdoll': self.title},
            'version': 0.4,
        }
        with open(os.path.join(OUT, filename), 'w', encoding='utf-8') as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
            f.write('\n')
        print('wrote', filename)


def W(name, typ):  # a widget turned into an input, for a link
    return {'name': name, 'type': typ, 'widget': {'name': name}}


def I(name, typ, optional=False):
    d = {'name': name, 'type': typ}
    if optional:
        d['shape'] = 7
    return d


# ---- 1: the neutral master picture, SDXL + OpenPose ------------------------------------------------------------------

def base_workflow():
    sdxl = read_prompt('sdxl-base.md')
    pose_words = block(sdxl, '## Pose words')
    negative = block(sdxl, '## Negative prompt')
    g = Graph('Paperdoll 1: neutral master picture (SDXL + OpenPose)')
    g.note((-460, 0), (420, 620), (
        "## Paperdoll step 1: the master picture\n\n"
        "One full-body neutral picture per character, in the shared Paperdoll pose. Everything else (expressions, the body "
        "parts) is made from it.\n\n"
        "1. Copy `paperdoll-pose-three-quarter-right-832x1216.png` from the repo's `workflow/poses/` into `ComfyUI/input/` and pick it in **Load pose**.\n"
        "2. Pick your SDXL checkpoint. If the character has a LoRA, select the **LoRA** node and press Ctrl+B to switch it on.\n"
        "3. Add the character's own description at the start of the positive prompt. Leave the pose words after it.\n"
        "4. ControlNet: an SDXL OpenPose model such as xinsir/controlnet-openpose-sdxl-1.0 (Apache-2.0) in `models/controlnet/`. Strength 0.8 to 1.0; lower it if the art turns stiff.\n"
        "5. Run. Check the **DWPose check** preview: its skeleton should sit close to the pose file.\n\n"
        "Keep the saved picture as the character's master. Sampler settings are a start: use what suits your checkpoint.\n\n"
        "Checklist: both arms clear of the body with a gap under each armpit; hair behind the shoulders; no cape or wide sleeve across the body; top of the hair and both feet inside the picture; flat light grey background."))

    ckpt = g.node('CheckpointLoaderSimple', (0, 0), (360, 100), ['your-sdxl-checkpoint.safetensors'],
                  outputs=[('MODEL', 'MODEL'), ('CLIP', 'CLIP'), ('VAE', 'VAE')], title='Load SDXL checkpoint')
    lora = g.node('LoraLoader', (0, 150), (360, 130), ['your-character-lora.safetensors', 0.8, 0.8],
                  inputs=[I('model', 'MODEL'), I('clip', 'CLIP')], outputs=[('MODEL', 'MODEL'), ('CLIP', 'CLIP')],
                  title='LoRA (off: Ctrl+B to switch on)', mode=4)
    g.link(ckpt, 0, lora, 'model'); g.link(ckpt, 1, lora, 'clip')
    pos = g.node('CLIPTextEncode', (400, 0), (420, 220), ['YOUR CHARACTER DESCRIPTION HERE, ' + pose_words],
                 inputs=[I('clip', 'CLIP')], outputs=[('CONDITIONING', 'CONDITIONING')], title='Positive: character + pose words',
                 color=('#232', '#353'))
    neg = g.node('CLIPTextEncode', (400, 260), (420, 180), [negative], inputs=[I('clip', 'CLIP')],
                 outputs=[('CONDITIONING', 'CONDITIONING')], title='Negative', color=('#322', '#533'))
    g.link(lora, 1, pos, 'clip'); g.link(lora, 1, neg, 'clip')
    pose = g.node('LoadImage', (0, 330), (360, 420), ['paperdoll-pose-three-quarter-right-832x1216.png', 'image'],
                  outputs=[('IMAGE', 'IMAGE'), ('MASK', 'MASK')], title='Load pose (Paperdoll standard pose)')
    cnl = g.node('ControlNetLoader', (400, 480), (420, 60), ['controlnet-openpose-sdxl-1.0-xinsir.safetensors'],
                 outputs=[('CONTROL_NET', 'CONTROL_NET')], title='Load OpenPose ControlNet (SDXL)')
    apply_ = g.node('ControlNetApplyAdvanced', (860, 0), (320, 190), [0.9, 0.0, 1.0],
                    inputs=[I('positive', 'CONDITIONING'), I('negative', 'CONDITIONING'), I('control_net', 'CONTROL_NET'),
                            I('image', 'IMAGE'), I('vae', 'VAE', optional=True)],
                    outputs=[('positive', 'CONDITIONING'), ('negative', 'CONDITIONING')], title='Apply pose')
    g.link(pos, 0, apply_, 'positive'); g.link(neg, 0, apply_, 'negative'); g.link(cnl, 0, apply_, 'control_net')
    g.link(pose, 0, apply_, 'image'); g.link(ckpt, 2, apply_, 'vae')
    lat = g.node('EmptyLatentImage', (860, 240), (320, 110), [832, 1216, 1], outputs=[('LATENT', 'LATENT')],
                 title='832 x 1216 (keep this size)')
    ks = g.node('KSampler', (1220, 0), (320, 270), [123456789, 'fixed', 30, 6.0, 'dpmpp_2m', 'karras', 1.0],
                inputs=[I('model', 'MODEL'), I('positive', 'CONDITIONING'), I('negative', 'CONDITIONING'), I('latent_image', 'LATENT')],
                outputs=[('LATENT', 'LATENT')])
    g.link(lora, 0, ks, 'model'); g.link(apply_, 0, ks, 'positive'); g.link(apply_, 1, ks, 'negative'); g.link(lat, 0, ks, 'latent_image')
    dec = g.node('VAEDecode', (1220, 320), (200, 50), None, inputs=[I('samples', 'LATENT'), I('vae', 'VAE')], outputs=[('IMAGE', 'IMAGE')])
    g.link(ks, 0, dec, 'samples'); g.link(ckpt, 2, dec, 'vae')
    save = g.node('SaveImage', (1580, 0), (420, 640), ['Paperdoll/master/character-master'], inputs=[I('images', 'IMAGE')],
                  title='Save master (rename it CharacterName-master.png)')
    g.link(dec, 0, save, 'images')
    dw = g.node('DWPreprocessor', (1220, 420), (320, 250),
                ['enable', 'enable', 'disable', 1024, 'yolox_l.onnx', 'dw-ll_ucoco_384_bs5.torchscript.pt', 'disable'],
                inputs=[I('image', 'IMAGE')], outputs=[('IMAGE', 'IMAGE'), ('POSE_KEYPOINT', 'POSE_KEYPOINT')], title='DWPose check')
    g.link(dec, 0, dw, 'image')
    prev = g.node('PreviewImage', (1220, 710), (320, 420), [], inputs=[I('images', 'IMAGE')], title='Skeleton found (compare with the pose file)')
    g.link(dw, 0, prev, 'images')
    g.group('Paperdoll 1: master picture', (-20, -60, 2040, 1220))
    g.save('paperdoll-1-master-sdxl-openpose.json')


# ---- 2: expressions, Qwen Image 2.1 editing only the face ------------------------------------------------------------

def expression_workflow():
    qwen = read_prompt('qwen-image-2.1-expressions.md')
    lines = block(qwen, '## Expression list')
    pattern = block(qwen, '## Prompt pattern')
    negative = block(qwen, '## Negative prompt')
    replace = pattern.replace('<label>', '\\1').replace('<face>', '\\2')
    g = Graph('Paperdoll 2: expressions (Qwen Image 2.1, face only)')
    g.note((-480, 0), (440, 760), (
        "## Paperdoll step 2: expressions\n\n"
        "Makes every expression from the master by changing only the face. Only the masked face is edited and pasted "
        "back, so the body, hair, outfit and framing stay identical and Paperdoll can lay each face onto the puppet.\n\n"
        "1. **Load master**: pick the character's master picture. Right-click it > *Open in MaskEditor* and paint over the face "
        "(eyes, brows, mouth, cheeks; not the hair). Save. You only paint it once per character.\n"
        "2. **Expressions**: one line per expression, `label: what the face does`. The labels are SillyTavern's. Delete lines you don't want.\n"
        "3. **File names**: change `Elowen` in the replace box of **File name** to the character's sprite folder name.\n"
        "4. Run once: it makes one picture per line. They are saved as `label-_00001_.png`, which SillyTavern reads as the label "
        "(the dash starts a sub-name), so they can go straight into the sprite folder.\n\n"
        "Models (Comfy-Org/Qwen-Image-2.1 on Hugging Face): `qwen_image_2.1_int8_convrot.safetensors` in diffusion_models, "
        "`qwen3vl_8b_int8_convrot.safetensors` in text_encoders, `qwen_image_2.1_vae_bf16.safetensors` in vae. The int8 files suit a 16 GB card.\n\n"
        "Check: lay an expression over the master at half opacity; only the face should differ.\n\n"
        "Qwen Image 2.1 is under the Qwen Research License: read it before you share or sell what you make."))

    load = g.node('LoadImage', (0, 0), (380, 520), ['Elowen-master.png', 'image'],
                  outputs=[('IMAGE', 'IMAGE'), ('MASK', 'MASK')], title='Load master (paint the face in MaskEditor)')
    crop = g.node('InpaintCropImproved', (0, 560), (380, 620),
                  ['bilinear', 'bicubic', False, 'ensure minimum resolution', 1024, 1024, 16384, 16384,
                   True, 8, False, 24, 0.1, False, 1.0, 1.0, 1.0, 1.0, 1.8, True, 1024, 1024, '32', 'cpu (compatible)'],
                  inputs=[I('image', 'IMAGE'), I('mask', 'MASK', optional=True), I('optional_context_mask', 'MASK', optional=True)],
                  outputs=[('stitcher', 'STITCHER'), ('cropped_image', 'IMAGE'), ('cropped_mask', 'MASK')],
                  title='Crop around the face (1024 x 1024)')
    g.link(load, 0, crop, 'image'); g.link(load, 1, crop, 'mask')
    exprs = g.node('easy promptLine', (420, 0), (460, 520), [lines, 0, 1000, True],
                   outputs=[('STRING', 'STRING'), ('COMBO', 'COMBO')], title='Expressions (one per line, label: face)',
                   color=('#232', '#353'))
    prm = g.node('RegexReplace', (920, 0), (420, 260),
                 ['', r'^\s*([A-Za-z_]+)\s*:\s*(.+?)\s*$', replace, True, False, False, 0],
                 inputs=[W('string', 'STRING')], outputs=[('STRING', 'STRING')], title='Prompt (from the line)')
    g.link(exprs, 0, prm, 'string')
    fname = g.node('RegexReplace', (920, 300), (420, 200),
                   ['', r'^\s*([A-Za-z_]+)\s*:.*$', r'Paperdoll/Elowen/\1-', True, False, False, 0],
                   inputs=[W('string', 'STRING')], outputs=[('STRING', 'STRING')], title='File name (change Elowen)')
    g.link(exprs, 0, fname, 'string')
    unet = g.node('UNETLoader', (420, 580), (420, 90), ['qwen_image_2.1_int8_convrot.safetensors', 'default'],
                  outputs=[('MODEL', 'MODEL')], title='Qwen Image 2.1 model')
    cache = g.node('QwenImage21Cache', (420, 710), (420, 90), ['auto', 'default'], inputs=[I('model', 'MODEL')],
                   outputs=[('MODEL', 'MODEL')])
    g.link(unet, 0, cache, 'model')
    clip = g.node('CLIPLoader', (420, 840), (420, 110), ['qwen3vl_8b_int8_convrot.safetensors', 'qwen_image', 'default'],
                  outputs=[('CLIP', 'CLIP')], title='Qwen3-VL 8B text encoder')
    vae = g.node('VAELoader', (420, 990), (420, 60), ['qwen_image_2.1_vae_bf16.safetensors'], outputs=[('VAE', 'VAE')])
    enc = g.node('TextEncodeQwenImage21', (1380, 0), (440, 420), ['', negative, 1024],
                 inputs=[I('clip', 'CLIP'), {'name': 'images.image_1', 'localized_name': 'image_1', 'type': 'IMAGE', 'shape': 7},
                         I('vae', 'VAE', optional=True), W('prompt', 'STRING'),
                         {'name': 'images.image_2', 'localized_name': 'image_2', 'type': 'IMAGE', 'shape': 7}],
                 outputs=[('positive', 'CONDITIONING'), ('negative', 'CONDITIONING'), ('latent', 'LATENT')],
                 title='Text Encode Qwen Image 2.1')
    g.link(clip, 0, enc, 'clip'); g.link(crop, 1, enc, 'images.image_1'); g.link(vae, 0, enc, 'vae'); g.link(prm, 0, enc, 'prompt')
    ks = g.node('KSampler', (1380, 460), (440, 270), [20261220, 'fixed', 25, 1.0, 'euler', 'simple', 1.0],
                inputs=[I('model', 'MODEL'), I('positive', 'CONDITIONING'), I('negative', 'CONDITIONING'), I('latent_image', 'LATENT')],
                outputs=[('LATENT', 'LATENT')], title='KSampler (cfg 1, as Qwen Image 2.1 expects)')
    g.link(cache, 0, ks, 'model'); g.link(enc, 0, ks, 'positive'); g.link(enc, 1, ks, 'negative'); g.link(enc, 2, ks, 'latent_image')
    dec = g.node('VAEDecode', (1380, 770), (220, 50), None, inputs=[I('samples', 'LATENT'), I('vae', 'VAE')], outputs=[('IMAGE', 'IMAGE')])
    g.link(ks, 0, dec, 'samples'); g.link(vae, 0, dec, 'vae')
    stitch = g.node('InpaintStitchImproved', (1380, 860), (300, 60), None,
                    inputs=[I('stitcher', 'STITCHER'), I('inpainted_image', 'IMAGE')], outputs=[('image', 'IMAGE')],
                    title='Paste the face back')
    g.link(crop, 0, stitch, 'stitcher'); g.link(dec, 0, stitch, 'inpainted_image')
    save = g.node('SaveImage', (1860, 0), (440, 680), ['Paperdoll/Elowen/expression-'],
                  inputs=[I('images', 'IMAGE'), W('filename_prefix', 'STRING')], title='Save expressions')
    g.link(stitch, 0, save, 'images'); g.link(fname, 0, save, 'filename_prefix')
    prev = g.node('PreviewImage', (1860, 720), (440, 420), [], inputs=[I('images', 'IMAGE')], title='Face crops as edited')
    g.link(dec, 0, prev, 'images')
    g.group('Paperdoll 2: expressions', (-20, -60, 2340, 1240))
    g.save('paperdoll-2-expressions-qwen-image-2.1.json')


# ---- 4: hand shapes, Qwen Image 2.1 editing only one hand -----------------------------------------------------------

def hand_workflow(guided=False):
    qwen = read_prompt('qwen-image-2.1-hands.md')
    lines = block(qwen, '## Hand shapes')
    pattern = block(qwen, '## Prompt pattern (from words)')
    guide_prompt = block(qwen, '## Prompt (from a hand guide)').strip()
    negative = block(qwen, '## Negative prompt')
    replace = pattern.replace('<label>', '\\1').replace('<hand>', '\\2')
    title = 'Paperdoll 4b: one hand shape from a hand guide (Qwen Image 2.1)' if guided else 'Paperdoll 4: hand shapes (Qwen Image 2.1, one hand only)'
    g = Graph(title)
    g.note((-480, 0), (440, 820), (
        f"## {title}\n\n"
        "Makes the master again with only one hand changed. The animator turns each picture into a hand shape a clip can "
        "switch to (Rig a picture > Hand shape).\n\n"
        "1. **Load master**: right-click > *Open in MaskEditor* and paint over the whole hand **and the space the new hand "
        "needs**. Stop at the wrist. One hand per run.\n"
        + ("2. **Hand guide**: pick a depth map from Paperdoll's `workflow/hands/` (copy the folder into ComfyUI/input). "
           "Lighter is nearer. Use the `-mirrored` copy for the other hand.\n"
           "3. **Shape name**: the name the shape gets (`fist`, `point`...). It goes in the file name.\n"
           if guided else
           "2. **Hand shapes**: one line per shape, `name: what the hand does`. Delete lines you don't want.\n"
           "3. **File names**: change `Elowen` in the replace box of **File name** to the character's name.\n")
        + "4. Run. Files are saved as `hand-<name>_00001_.png`.\n\n"
        "Check: lay a result over the master at half opacity; only the hand should differ, with five fingers on the same wrist.\n\n"
        "Models as in workflow 2 (Comfy-Org/Qwen-Image-2.1). Qwen Image 2.1 is under the Qwen Research License."
        + ("\n\nHand guides: sd-webui-depth-lib by Jexom, MIT licence." if guided else "")))

    load = g.node('LoadImage', (0, 0), (380, 520), ['Elowen-master.png', 'image'],
                  outputs=[('IMAGE', 'IMAGE'), ('MASK', 'MASK')], title='Load master (paint the hand in MaskEditor)')
    crop = g.node('InpaintCropImproved', (0, 560), (380, 620),
                  ['bilinear', 'bicubic', False, 'ensure minimum resolution', 1024, 1024, 16384, 16384,
                   True, 8, False, 24, 0.1, False, 1.0, 1.0, 1.0, 1.0, 2.2, True, 1024, 1024, '32', 'cpu (compatible)'],
                  inputs=[I('image', 'IMAGE'), I('mask', 'MASK', optional=True), I('optional_context_mask', 'MASK', optional=True)],
                  outputs=[('stitcher', 'STITCHER'), ('cropped_image', 'IMAGE'), ('cropped_mask', 'MASK')],
                  title='Crop around the hand (1024 x 1024)')
    g.link(load, 0, crop, 'image'); g.link(load, 1, crop, 'mask')
    if guided:
        guide = g.node('LoadImage', (420, 0), (460, 460), ['fist_front.png', 'image'],
                       outputs=[('IMAGE', 'IMAGE'), ('MASK', 'MASK')], title='Hand guide (from workflow/hands)')
        fname = g.node('PrimitiveStringMultiline', (920, 300), (420, 120), ['Paperdoll/Elowen/hand-fist_'],
                       outputs=[('STRING', 'STRING')], title='File name (change Elowen and fist)')
    else:
        shapes = g.node('easy promptLine', (420, 0), (460, 520), [lines, 0, 1000, True],
                        outputs=[('STRING', 'STRING'), ('COMBO', 'COMBO')], title='Hand shapes (one per line, name: hand)',
                        color=('#232', '#353'))
        prm = g.node('RegexReplace', (920, 0), (420, 260),
                     ['', r'^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$', replace, True, False, False, 0],
                     inputs=[W('string', 'STRING')], outputs=[('STRING', 'STRING')], title='Prompt (from the line)')
        g.link(shapes, 0, prm, 'string')
        fname = g.node('RegexReplace', (920, 300), (420, 200),
                       ['', r'^\s*([A-Za-z0-9_]+)\s*:.*$', r'Paperdoll/Elowen/hand-\1_', True, False, False, 0],
                       inputs=[W('string', 'STRING')], outputs=[('STRING', 'STRING')], title='File name (change Elowen)')
        g.link(shapes, 0, fname, 'string')
    unet = g.node('UNETLoader', (420, 580), (420, 90), ['qwen_image_2.1_int8_convrot.safetensors', 'default'],
                  outputs=[('MODEL', 'MODEL')], title='Qwen Image 2.1 model')
    cache = g.node('QwenImage21Cache', (420, 710), (420, 90), ['auto', 'default'], inputs=[I('model', 'MODEL')],
                   outputs=[('MODEL', 'MODEL')])
    g.link(unet, 0, cache, 'model')
    clip = g.node('CLIPLoader', (420, 840), (420, 110), ['qwen3vl_8b_int8_convrot.safetensors', 'qwen_image', 'default'],
                  outputs=[('CLIP', 'CLIP')], title='Qwen3-VL 8B text encoder')
    vae = g.node('VAELoader', (420, 990), (420, 60), ['qwen_image_2.1_vae_bf16.safetensors'], outputs=[('VAE', 'VAE')])
    enc_inputs = [I('clip', 'CLIP'), {'name': 'images.image_1', 'localized_name': 'image_1', 'type': 'IMAGE', 'shape': 7},
                  I('vae', 'VAE', optional=True)]
    if not guided:
        enc_inputs.append(W('prompt', 'STRING'))
    enc_inputs.append({'name': 'images.image_2', 'localized_name': 'image_2', 'type': 'IMAGE', 'shape': 7})
    if guided:
        enc_inputs.append({'name': 'images.image_3', 'localized_name': 'image_3', 'type': 'IMAGE', 'shape': 7})
    enc = g.node('TextEncodeQwenImage21', (1380, 0), (440, 420), [guide_prompt if guided else '', negative, 1024],
                 inputs=enc_inputs,
                 outputs=[('positive', 'CONDITIONING'), ('negative', 'CONDITIONING'), ('latent', 'LATENT')],
                 title='Text Encode Qwen Image 2.1')
    g.link(clip, 0, enc, 'clip'); g.link(crop, 1, enc, 'images.image_1'); g.link(vae, 0, enc, 'vae')
    if guided:
        g.link(guide, 0, enc, 'images.image_2')
    else:
        g.link(prm, 0, enc, 'prompt')
    ks = g.node('KSampler', (1380, 460), (440, 270), [20261221, 'fixed', 25, 1.0, 'euler', 'simple', 1.0],
                inputs=[I('model', 'MODEL'), I('positive', 'CONDITIONING'), I('negative', 'CONDITIONING'), I('latent_image', 'LATENT')],
                outputs=[('LATENT', 'LATENT')], title='KSampler (cfg 1, as Qwen Image 2.1 expects)')
    g.link(cache, 0, ks, 'model'); g.link(enc, 0, ks, 'positive'); g.link(enc, 1, ks, 'negative'); g.link(enc, 2, ks, 'latent_image')
    dec = g.node('VAEDecode', (1380, 770), (220, 50), None, inputs=[I('samples', 'LATENT'), I('vae', 'VAE')], outputs=[('IMAGE', 'IMAGE')])
    g.link(ks, 0, dec, 'samples'); g.link(vae, 0, dec, 'vae')
    stitch = g.node('InpaintStitchImproved', (1380, 860), (300, 60), None,
                    inputs=[I('stitcher', 'STITCHER'), I('inpainted_image', 'IMAGE')], outputs=[('image', 'IMAGE')],
                    title='Paste the hand back')
    g.link(crop, 0, stitch, 'stitcher'); g.link(dec, 0, stitch, 'inpainted_image')
    save = g.node('SaveImage', (1860, 0), (440, 680), ['Paperdoll/Elowen/hand-'],
                  inputs=[I('images', 'IMAGE'), W('filename_prefix', 'STRING')], title='Save hand shapes')
    g.link(stitch, 0, save, 'images'); g.link(fname, 0, save, 'filename_prefix')
    prev = g.node('PreviewImage', (1860, 720), (440, 420), [], inputs=[I('images', 'IMAGE')], title='Hand crops as edited')
    g.link(dec, 0, prev, 'images')
    g.group(title.split(' (')[0], (-20, -60, 2340, 1240))
    g.save('paperdoll-4b-hand-shape-from-guide-qwen-image-2.1.json' if guided else 'paperdoll-4-hand-shapes-qwen-image-2.1.json')


# ---- 3: body parts, See-through layers + DWPose keypoints ------------------------------------------------------------

def parts_workflow():
    g = Graph('Paperdoll 3: body parts (See-through layers + DWPose joints)')
    g.note((-480, 0), (440, 820), (
        "## Paperdoll step 3: body parts\n\n"
        "Writes everything tools/build_rig.py needs to make the character's rig folder.\n\n"
        "1. **Load master**: the character's master picture from step 1 (no mask).\n"
        "2. Run. You get, in `ComfyUI/output/Paperdoll/parts/`:\n"
        "   - `pose_00001.json`: the joints DWPose found.\n"
        "   - `cutout_00001_.png`: the master with its background removed (for quick mode).\n"
        "   - See-through's layers: `paperdoll_<date>_<id>_<layer>.png` and `..._layers.json` in `ComfyUI/output/`.\n"
        "3. Build the rig with ComfyUI's own Python (it has Pillow and NumPy):\n\n"
        "```\npython build_rig.py --layers output/paperdoll_..._layers.json --pose output/Paperdoll/parts/pose_00001.json --master Elowen-master.png --out Elowen/rig --name Elowen\n```\n"
        "   Quick mode, if See-through is not installed: `--cutout output/Paperdoll/parts/cutout_00001_.png` instead of `--layers` and `--master`.\n"
        "4. Open `rig/preview.png`: it should look like the master. Copy the `rig` folder into the character's SillyTavern sprite folder.\n\n"
        "**See-through** is not part of ComfyUI-Easy-Install: install jtydhr88/ComfyUI-See-through with ComfyUI-Manager. "
        "Its models download on first use (about 16 GB of graphics memory at 1280 px). If you skip it, delete or bypass the See-through group and use quick mode.\n\n"
        "Close other programs using graphics memory first. If it runs out of memory: set resolution_depth to 720, then resolution to 1024, then group_offload on."))
    load = g.node('LoadImage', (0, 0), (380, 520), ['Elowen-master.png', 'image'],
                  outputs=[('IMAGE', 'IMAGE'), ('MASK', 'MASK')], title='Load master')
    dw = g.node('DWPreprocessor', (420, 0), (340, 250),
                ['enable', 'enable', 'enable', 1024, 'yolox_l.onnx', 'dw-ll_ucoco_384_bs5.torchscript.pt', 'disable'],
                inputs=[I('image', 'IMAGE')], outputs=[('IMAGE', 'IMAGE'), ('POSE_KEYPOINT', 'POSE_KEYPOINT')], title='DWPose: find the joints')
    g.link(load, 0, dw, 'image')
    kps = g.node('SavePoseKpsAsJsonFile', (800, 0), (340, 80), ['Paperdoll/parts/pose'], inputs=[I('pose_kps', 'POSE_KEYPOINT')],
                 title='Save joints (pose_00001.json)')
    g.link(dw, 1, kps, 'pose_kps')
    pv = g.node('PreviewImage', (800, 120), (340, 420), [], inputs=[I('images', 'IMAGE')], title='Joints found')
    g.link(dw, 0, pv, 'images')
    rm = g.node('RMBG', (420, 300), (340, 300), ['RMBG-2.0', 1.0, 1024, 0, 0, False, True, False, 'Alpha', '#222222'],
                inputs=[I('image', 'IMAGE')], outputs=[('IMAGE', 'IMAGE'), ('MASK', 'MASK'), ('MASK_IMAGE', 'IMAGE')],
                title='Remove background (for quick mode)')
    g.link(load, 0, rm, 'image')
    sv = g.node('SaveImage', (800, 580), (340, 420), ['Paperdoll/parts/cutout'], inputs=[I('images', 'IMAGE')], title='Save cutout')
    g.link(rm, 0, sv, 'images')
    # See-through, as in its own seethrough-basic.json, at 1280 px.
    ld = g.node('SeeThrough_LoadLayerDiffModel', (1200, 0), (380, 210),
                ['layerdifforg/seethroughv0.0.2_layerdiff3d', '', '', 'none', True, False, True],
                outputs=[('layerdiff_model', 'SEETHROUGH_LAYERDIFF_MODEL')])
    dm = g.node('SeeThrough_LoadDepthModel', (1200, 250), (380, 160),
                ['layerdifforg/seethroughv0.0.1_marigold', 'none', True, False, True],
                outputs=[('depth_model', 'SEETHROUGH_DEPTH_MODEL')])
    gl = g.node('SeeThrough_GenerateLayers', (1620, 0), (340, 160), [42, 'fixed', 1280, 30],
                inputs=[I('image', 'IMAGE'), I('layerdiff_model', 'SEETHROUGH_LAYERDIFF_MODEL')],
                outputs=[('layers', 'SEETHROUGH_LAYERS'), ('preview', 'IMAGE')])
    g.link(load, 0, gl, 'image'); g.link(ld, 0, gl, 'layerdiff_model')
    gd = g.node('SeeThrough_GenerateDepth', (1620, 200), (340, 130), [42, 'fixed', -1],
                inputs=[I('layers', 'SEETHROUGH_LAYERS'), I('depth_model', 'SEETHROUGH_DEPTH_MODEL')],
                outputs=[('layers_depth', 'SEETHROUGH_LAYERS_DEPTH'), ('preview', 'IMAGE')])
    g.link(gl, 0, gd, 'layers'); g.link(dm, 0, gd, 'depth_model')
    pp = g.node('SeeThrough_PostProcess', (1620, 370), (340, 110), [True, True],
                inputs=[I('layers_depth', 'SEETHROUGH_LAYERS_DEPTH')], outputs=[('parts', 'SEETHROUGH_PARTS'), ('preview', 'IMAGE')])
    g.link(gd, 0, pp, 'layers_depth')
    sp = g.node('SeeThrough_SavePSD', (2000, 0), (340, 160), ['paperdoll', 'Download PSD', 'Download Depth PSD'],
                inputs=[I('parts', 'SEETHROUGH_PARTS')], outputs=[('info_file', 'STRING')], title='Save layers (and PSD)')
    g.link(pp, 0, sp, 'parts')
    lp = g.node('PreviewImage', (2000, 200), (340, 420), [], inputs=[I('images', 'IMAGE')], title='Layers put back together')
    g.link(pp, 1, lp, 'images')
    g.group('DWPose joints and the cutout (always)', (400, -60, 760, 1080), '#3f789e')
    g.group('See-through layers (optional: bypass with Ctrl+B if not installed)', (1180, -60, 1180, 700), '#8a6d3b')
    g.save('paperdoll-3-parts-seethrough-dwpose.json')


if __name__ == '__main__':
    base_workflow()
    expression_workflow()
    parts_workflow()
    hand_workflow()
    hand_workflow(guided=True)
