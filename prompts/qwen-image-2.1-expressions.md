# Step 2: expressions (Qwen Image 2.1, face only)

Every expression is an edit of the master picture that changes only the face. The workflow
(`workflow/paperdoll-2-expressions-qwen-image-2.1.json`) crops around a face mask you paint once, edits that crop with
Qwen Image 2.1, and pastes only the masked face back. The body, hair, outfit, framing and background stay pixel for
pixel the same, so the face lands in the same place on every expression and Paperdoll can lay it over the puppet's
head.

## How the workflow uses this file

`tools/make_workflows.py` copies the expression list and the prompt pattern below into the workflow. You can also
edit them right in ComfyUI: the list is the **Expressions** box, the pattern is the replace text of the **Prompt** box.

- One line per expression: `label: what the face does`.
- The label is SillyTavern's expression name. Files are saved as `label-_00001_.png`; SillyTavern reads everything
  before the dash as the label, so `joy-_00001_.png` is the joy sprite.
- `<label>` and `<face>` in the pattern are filled from each line.
- `neutral` is the master itself, so it is not in the list.

## Prompt pattern

```
Change only the facial expression to <label>: <face>. Keep the face shape, eye colour, skin, hair, art style, lighting and colours exactly the same. Do not move, turn or resize the head.
```

## Negative prompt

Qwen Image 2.1 runs at cfg 1 in this workflow, where the negative prompt is not used. It is kept for anyone who raises
cfg.

```
different art style, different eye colour, blurry, distorted face, extra eyes, text, watermark
```

## Expression list

```
admiration: eyes wide and shining, eyebrows lifted, soft open-mouthed smile
amusement: eyes slightly squinted with laughter, wide grin
anger: eyebrows drawn down and together, glaring eyes, mouth tight and turned down
annoyance: one eyebrow lowered, eyes narrowed, flat pressed lips
approval: gentle confident smile, relaxed eyes, small nod of the brows
caring: soft warm eyes, eyebrows tilted up in the middle, tender small smile
confusion: one eyebrow raised and the other lowered, slightly open mouth
curiosity: eyebrows raised, eyes bright and attentive, lips slightly parted
desire: half-lidded eyes, light blush on the cheeks, lips slightly parted
disappointment: eyebrows tilted up, eyes looking down, small frown
disapproval: eyebrows lowered, eyes narrowed, mouth pulled to one side
disgust: nose wrinkled, upper lip raised, eyebrows pulled down
embarrassment: strong blush across the cheeks, eyes looking away, awkward small smile
excitement: eyes wide and sparkling, eyebrows high, big open smile
fear: eyes wide with small pupils, eyebrows raised and drawn together, mouth open
gratitude: warm closed-eye smile, eyebrows relaxed
grief: eyes closed, tears on the cheeks, eyebrows tilted up, mouth trembling
joy: bright smile showing teeth, eyes curved with happiness
love: soft shining eyes, gentle blush, warm closed-lip smile
nervousness: eyes darting to the side, eyebrows tilted up, tense uneven smile, small sweat drop
optimism: hopeful raised eyebrows, bright eyes, light smile
pride: chin-up confident look, eyes half closed, smug smile
realization: eyes wide, eyebrows raised, mouth open in a small o
relief: eyes softly closed, eyebrows relaxed, small exhaled smile
remorse: eyes lowered, eyebrows tilted up, lips pressed together
sadness: eyes glistening, eyebrows tilted up, corners of the mouth turned down
surprise: eyebrows raised high, eyes wide, mouth open
```

## Checking an expression

Lay it over the master at half opacity in any image editor: only the face should change. Because the workflow pastes
back only the masked face, the rest cannot drift; if the face itself looks off (a different art style, the eyes
changed colour), run that line again with another seed or reword it.

## Licence

Qwen Image 2.1 is released under the Qwen Research License, unlike the Apache-2.0 Qwen-Image-Edit-2509. Its terms are
worth reading before you share or sell art made with it.
