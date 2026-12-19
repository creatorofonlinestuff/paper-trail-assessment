/**
 * Curated unseen texts used by the offline generator and as calibration
 * exemplars for AI generation. Original passages written for Papertrail;
 * attributions are fictional. Every passage is line-addressable.
 */

import type { LangLitText, LangLitTextType } from './types.ts';

export interface SampledText extends LangLitText {
  textType: LangLitTextType;
  pairedWith?: LangLitText;
}

export const SAMPLE_TEXTS: SampledText[] = [
  {
    id: 'sample-prose',
    textType: 'prose_fiction',
    title: 'The Inventory of Quiet Rooms',
    author: 'Halina Vasquez',
    context: 'Opening of a contemporary novel. The narrator returns to a childhood house being sold.',
    lines: [
      'The house was sold in spring, and I have decided to remember it accurately.',
      'My brother says I was not there that summer. He says this kindly, the way one',
      'corrects a child who has misremembered a birthday. But I have the inventory:',
      'forty-two windows, a cellar that smelled of pears, and the piano we were told',
      'never to open. I remember the piano open. I remember my mother\'s hands inside',
      'it, among the wires, as though she were tuning something that had gone wrong',
      'in the weather. She kept a ledger of repairs and wrote in it every evening,',
      'and because she wrote it down, my brother believes the ledger more than me.',
      'The ledger has one entry for July: "Strings damp. Left as is." He reads it as',
      'proof that nothing happened. I read it as a confession, or a receipt, or the',
      'beginning of the habit she had afterward of leaving rooms without saying where',
      'she was going. When the buyers came, I walked them through the house and told',
      'them the truth about the cellar, the pears, the piano. They bought it anyway.',
    ],
  },
  {
    id: 'sample-poetry',
    textType: 'poetry',
    title: 'At the Threshold',
    author: 'Emeka Osei',
    context: 'A contemporary lyric poem. The speaker stands on a bridge their father knew.',
    lines: [
      'The river keeps its own account of hours;',
      'it turns the bridge\'s shadow into rope',
      'and pulls. My father stood here once, his coat',
      'held shut with wire, and called the water "ours" -',
      '',
      'as if a thing that moves could be possessed.',
      'I did not answer. Underneath the planks',
      'the current sorted stones into their ranks,',
      'each one too small to hold, too hard to press',
      '',
      'into a reason. Now the lamplight leans',
      'across the rail and lets the river go.',
      'I keep my father\'s sentence. Even so,',
      'the bridge forgets us; water intervenes',
      '',
      'between what we intended and what stayed.',
      'I let the dark go by. I am not afraid.',
    ],
  },
  {
    id: 'sample-speech',
    textType: 'op_ed_speech',
    title: 'Remarks at the Harbor Schools Assembly',
    author: 'Councillor Mira Bell',
    context: 'A civic speech delivered to families, teachers and the press at a harbor school.',
    lines: [
      'We are told that the harbor is a resource, and resources are to be spent.',
      'We are told that the schools are a cost, and costs are to be trimmed.',
      'I want to speak plainly, because the hour is late and the children in the balcony',
      'have already heard enough plain things turned into promises.',
      'There is a kind of arithmetic that counts a library as a line item and a coastline',
      'as an asset, and then wonders why the town feels poor. I have seen that arithmetic.',
      'I have seen it in the minutes of meetings where no one raised a hand.',
      'But I have also seen a teacher keep a room open until the light failed,',
      'and a fisherman teach a class to read a tide chart without a chart,',
      'and a girl from this school stand up at a hearing and correct the record.',
      'Let the record be corrected again. Let the harbor be a school, and the school a harbor:',
      'a place where what comes in is not always what was expected, and what is kept',
      'is not always what was paid for.',
    ],
  },
  {
    id: 'sample-satire',
    textType: 'satire',
    title: 'Minutes of the Committee for Common Sense',
    author: 'Anonymous (institutional parody)',
    context: 'A satirical set of meeting minutes, adapted from a civic newsletter.',
    lines: [
      '(Agenda item 4: whether to open a window)',
      '',
      'Present: the Chair, the Vice Chair, the Member for Ventilation, and a quorum of',
      'concerns. The Chair noted that a window, while technically an opening, is not a',
      'process. The Member for Ventilation observed that air had historically entered',
      'rooms by this method, but conceded that history is not policy.',
      'A motion to form a Subcommittee on Airflow was carried after debate, with one',
      'abstention from the Chair, who wished it recorded that he had "seen a window once,',
      'in a museum." The Subcommittee will report in June, or in the event of a breeze,',
      'whichever is later. The meeting was adjourned when someone opened the window.',
    ],
  },
  {
    id: 'sample-visual',
    textType: 'visual_campaign',
    title: 'Every Minute Counts - crossing campaign poster',
    author: 'The Safe Routes Collective',
    context: 'An advocacy campaign poster placed at a school gate. Copy and layout are part of the text.',
    lines: [
      '[Poster copy]',
      'EVERY MINUTE COUNTS',
      '1 in 3 students walks more than twenty minutes to school.',
      'A crossing guard costs less than a traffic light.',
      'Sign the petition at the back of the hall.',
      '[Visual: a pedestrian inside a crosswalk; a clock face bleeds into the road markings.]',
    ],
  },
  {
    id: 'sample-paired-a',
    textType: 'paired_texts',
    title: 'Letter to the Harbor Board',
    author: 'A. Okafor, East Shore Parents\' Committee',
    context: 'Archival letter, 14 March 1923.',
    lines: [
      'Gentlemen,',
      'I write for the families of the east shore, who have asked me to say what',
      'politeness keeps us from saying aloud: the new ferry schedule serves the',
      'warehouses and not the children. The first boat is at seven; school is at eight;',
      'the distance is a mile of mud. We are told to be patient. We have been patient',
      'since the war. If a schedule is a promise, ours has been broken quietly, and',
      'we would like it mended before the herring run.',
      'Respectfully, A. Okafor, for the East Shore Parents\' Committee',
    ],
    pairedWith: {
      id: 'sample-paired-b',
      title: 'Crossing the Water, Again',
      author: 'The Harbor Ledger (editorial)',
      context: 'Editorial, 2026.',
      lines: [
        'The ferry timetable is a small document that tells a large truth about whom a',
        'city expects to wait. This spring the board moved the first boat to 6:40 a.m.',
        'and called it an improvement for commuters. For the students who cross at the',
        'east landing, the change removes the only margin they had between the tide and',
        'the bell. A schedule is a promise. The board should keep this one, or say',
        'plainly that the children are the ones who should wait.',
      ],
    },
  },
];

export function sampleTextFor(textType: LangLitTextType): SampledText {
  return SAMPLE_TEXTS.find((text) => text.textType === textType) || SAMPLE_TEXTS[0];
}
