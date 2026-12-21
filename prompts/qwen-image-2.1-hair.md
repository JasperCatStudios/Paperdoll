# Separate hair: a bald master and its hair (Qwen Image 2.1)

Hair that hangs past the neck (side locks over the shoulders, a long fall down the back) gets cut with the body,
so it stays still when the head tilts. The fix is to keep the hair on its own layers that move with the head.

You need two pictures that line up pixel for pixel: the **bald master** and **the same picture with hair**. The
animator's **Rig a picture** window splits the hair off by comparing them: hair over the figure becomes the front hair,
hair beside or behind it becomes the back hair. Both layers turn with the head.

## The easy way: take the hair off a finished master

1. Make the master as usual (step 1, [sdxl-base.md](sdxl-base.md)), with the hair.
2. Load it in workflow 2 (the Qwen Image 2.1 expressions workflow), paint the mask over **all of the hair and the
   whole head**, and use the bald prompt below as the only line of the prompt list. The face is inside the mask, so
   check that it comes out the same; if it changes, paint the mask round the face and run again.
3. Rig the **bald** picture in the animator, then press **Same picture with hair…** and pick the master with hair.

## The other way: start bald, add the hair

Make the master bald in step 1 (add `bald, shaved head, no hair` to the positive prompt and `hair` to the negative),
then use Qwen Image 2.1 with the hair prompt below and a mask over the head and where the hair will fall. Both
pictures must stay 832 × 1216.

## Prompts

Bald (from a master with hair):

```
Remove all of the hair. The character is completely bald with a smooth, round scalp of the same skin colour. Keep the face, ears, eyebrows, neck, body, clothes, art style, lighting and colours exactly the same. Do not move, turn or resize the head.
```

Hair (on a bald master):

```
Give the character <describe the hair: long straight pink hair to the waist with blunt bangs>. Keep the face, ears, eyebrows, neck, body, clothes, art style, lighting and colours exactly the same. Do not move, turn or resize the head. Keep the hair away from the arms.
```

Negative prompt (both):

```
changed face, different eyes, moved head, extra hair on the arms, hat, hood, blurry, lowres, watermark, text
```

## Checking the hair

- Press **Build**, then **Test the rig**: in the head tilts, the hair should move with the head and leave no bald
  patch or a strip of hair on the shoulders.
- Hair that lies over the arms will cover the arms when they move. Keep it behind the shoulders in the prompt, or brush
  it out of the front hair later.
- See-through (workflow 3) splits hair into front and back layers by itself; if you use it, you don't need this step.
