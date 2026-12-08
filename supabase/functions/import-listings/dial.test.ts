import { assertEquals } from 'jsr:@std/assert@1';

import { refinishedDialHold } from './dial.ts';

const title = 'Original dial';

Deno.test('a dial that was altered is held', () => {
  const held = [
    'refinished dial',
    'beautifully refinished dial',
    'custom refinished Emerald Green dial',
    'refinished Smoked Sapphire dial',
    'Its Omega dial has been meticulously refinished',
    'Its dial has been meticulously custom refinished',
    'The dial has been expertly refinished',
    'Its dial was restored by one of the leading dial experts',
    'Professionally Restored Silver Dial',
    'Dial: Professionally Restored Dial',
    'Possibly Redial',
    'It has a factory service dial',
    'a replacement pie pan service dial with luminova indexes',
    'non-luminous dial which has been reprinted',
    'The dial is relumed',
    'The dial and hands have been relumed',
    'the lume plots on both the dial and the hands have been relumed',
    'Hands and Dial - Original and have been professionaly refinished',
    'Refinished dials run rampant',
    'Most of these watches long ago lost that second name to a service dial',
    '文字盤はリダン',
    '文字盤を再塗装',
    '文字盤再生済み',
  ];
  for (const text of held) {
    assertEquals(refinishedDialHold({ title, text }), true, text);
  }
});

Deno.test('an original dial, and work that is not the dial, stays publishable', () => {
  const kept = [
    'original dial, not refinished',
    'never refinished',
    'This is not a refinished dial trying to look old',
    'The case has been professionally refinished',
    'professionally refinished with black PVD coating',
    'The case presents cleanly, having likely been professionally refinished during a past service. The silver dial is in great shape',
    'The hands have been relumed',
    'The second hand has been relumed',
    'the hour hand looks like it was possibly re-lumed',
    'gorgeous restored condition with royal amethyst dial',
    'square lume plots',
    'Original, Unrestored and Untouched White Dial',
    'It has not been redialed, relumed, or polished',
    '再塗装ではない',
    'リダンなし',
    '文字盤再生していない',
    'We see no evidence of redial work',
    'no signs of redial or refinishing',
    'which was never sent out to be reprinted',
    'Nothing here has been touched or reprinted',
    'an unrepainted dial',
    'dials did not refinish well',
    'Nothing has been refinished or relumed, and the surface wear on the case reads as a life',
    'original non-refinished dial keeping time',
    'Please inquire if you would like the dial expertly restored',
  ];
  for (const text of kept) {
    assertEquals(refinishedDialHold({ title, text }), false, text);
  }
});
