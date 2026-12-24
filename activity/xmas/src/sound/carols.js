// 八音盒的曲谱：公有领域的圣诞曲。melody 是 [音高, 拍数]；chords 是 [低音, 三度音程, 拍数]，低音为 0 是休止
const [C5, D5, E5, F5, G5] = [72, 74, 76, 77, 79];
const major = (bass, beats) => [bass, 4, beats];

const JINGLE = {
  opening: [[E5, 1], [E5, 1], [E5, 2], [E5, 1], [E5, 1], [E5, 2], [E5, 1], [G5, 1], [C5, 1.5], [D5, 0.5], [E5, 4]],
  middle: [[F5, 1], [F5, 1], [F5, 1.5], [F5, 0.5], [F5, 1], [E5, 1], [E5, 1], [E5, 0.5], [E5, 0.5]],
};

const SONGS = [
  // Jingle Bells
  {
    bpm: 152,
    sleigh: true,
    melody: [
      ...JINGLE.opening, ...JINGLE.middle, [E5, 1], [D5, 1], [D5, 1], [E5, 1], [D5, 2], [G5, 2],
      ...JINGLE.opening, ...JINGLE.middle, [G5, 1], [G5, 1], [F5, 1], [D5, 1], [C5, 4],
    ],
    chords: [major(48, 16), major(53, 4), major(48, 4), major(50, 4), major(55, 4), major(48, 16), major(53, 4), major(48, 4), major(55, 4), major(48, 4)],
  },
  // We Wish You a Merry Christmas
  {
    bpm: 132,
    sleigh: false,
    melody: [
      [74, 1], [79, 1], [79, 0.5], [81, 0.5], [79, 0.5], [78, 0.5], [76, 1], [76, 1],
      [76, 1], [81, 1], [81, 0.5], [83, 0.5], [81, 0.5], [79, 0.5], [78, 1], [74, 1],
      [74, 1], [83, 1], [83, 0.5], [84, 0.5], [83, 0.5], [81, 0.5], [79, 1], [76, 1],
      [74, 0.5], [74, 0.5], [76, 1], [81, 1], [78, 1], [79, 2],
    ],
    chords: [[0, 0, 1], major(55, 3), major(48, 3), major(57, 3), major(50, 3), major(59, 3), [52, 3, 3], major(48, 1), major(50, 2), major(55, 2)],
  },
];

/** 旋律升一个八度，和弦拆成每拍一下，合成按时间排好的一串音 */
function arrange({ melody, chords }) {
  const notes = [];
  let beat = 0;
  for (const [pitch, beats] of melody) {
    notes.push({ beat, pitch: pitch + 12, gain: 0.16, decay: 1.1 + beats * 0.5, pulse: false });
    beat += beats;
  }
  const length = beat;
  beat = 0;
  for (const [bass, third, beats] of chords) {
    for (let i = 0; bass > 0 && i < beats; i++) {
      if (i === 0) notes.push({ beat, pitch: bass, gain: 0.13, decay: 2.2, pulse: true });
      else
        notes.push(
          { beat: beat + i, pitch: bass + 12 + third, gain: 0.05, decay: 1, pulse: true },
          { beat: beat + i, pitch: bass + 19, gain: 0.05, decay: 1, pulse: false },
        );
    }
    beat += beats;
  }
  return { notes: notes.sort((a, b) => a.beat - b.beat), length };
}

/** pulse 的音上跟一声雪橇铃，sleigh 为 false 的曲子不跟 */
export const CAROLS = SONGS.map(({ bpm, sleigh, ...score }) => ({ bpm, sleigh, ...arrange(score) }));
