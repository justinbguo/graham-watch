import { assertEquals } from 'jsr:@std/assert@1';

import { modernHold } from './modern.ts';

Deno.test('current lines are held from the title or the model', () => {
  const held = [
    { title: 'Tudor Royal 41' },
    { title: 'Royal 41', brand: 'Tudor', model: 'Royal' },
    { title: 'Oris Aquis Small Seconds Date' },
    { title: 'DOXA Sub 200 Aquamarine' },
    { title: 'Sub 200', brand: 'DOXA', model: 'Sub 200' },
    { title: 'Ball Engineer Hydrocarbon GMT' },
    { title: 'Hydrocarbon', brand: 'Ball', model: 'Engineer Hydrocarbon GMT' },
    { title: 'Tudor Black Bay Heritage' },
    { title: 'Baltic Aquascaphe Classic' },
    { title: 'Omega Seamaster Planet Ocean' },
    { title: 'Omega Seamaster Aqua Terra' },
    { title: 'TAG Heuer Aquaracer' },
    { title: 'Longines HydroConquest' },
    { title: 'Farer Porthleven' },
    { title: 'Steinhart Ocean 1' },
    { title: 'Bell & Ross BR 03' },
    { title: 'BR03-92', brand: 'Bell & Ross' },
  ];
  for (const input of held) {
    assertEquals(modernHold(input), true, input.title);
  }
});

Deno.test('vintage names and the Heuer 2000 line stay publishable', () => {
  const kept = [
    { title: '1968 Rolex Submariner' },
    { title: 'Omega Speedmaster' },
    { title: 'DOXA Sub 300' },
    { title: 'Audemars Piguet Royal Oak' },
    { title: 'Ball Trainmaster' },
    { title: 'TAG Heuer 2000' },
    { title: 'TAG Heuer 2000 Series' },
    { title: 'Heuer Series 2000 Professional' },
    { title: 'Sub 200m' },
    { title: 'Omega Speedmaster', year: 1999 },
    { title: 'Omega Speedmaster', year: null },
    { title: 'c. 1965 Omega Speedmaster' },
    { title: 'Omega Speedmaster 2027' },
  ];
  for (const input of kept) {
    assertEquals(modernHold(input), false, input.title);
  }
});

Deno.test('a known year of 2000 or later holds, including a year written in the title', () => {
  assertEquals(modernHold({ title: 'Omega Speedmaster', year: 2000 }), true);
  assertEquals(modernHold({ title: 'Rolex Submariner', year: 2016 }), true);
  assertEquals(modernHold({ title: 'Omega Speedmaster ca. 2013' }), true);
  assertEquals(modernHold({ title: 'TAG Heuer 2000', year: 2000 }), true);
});
