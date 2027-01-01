// Original enamel pins. Only fixed artwork is emitted into the reader's SVG;
// no app names or strings from ActivityWatch enter SVG attributes.
function medalArt(id, tier) {
  const navy = '#132443',
    coral = '#ff674a',
    paper = '#fff4ce',
    mint = '#63e5c3',
    gold = '#ffcd52',
    blue = '#679cff',
    lilac = '#c899fc';
  const trim = { 普通: paper, 稀有: mint, 史诗: lilac, 传说: gold }[tier] || paper;
  const colors = ['#194671', '#4c3483', '#006760', '#923c5b'];
  const field = colors[Array.from(String(id)).reduce((n, c) => n + c.charCodeAt(0), 0) % 4];
  const path = (d, fill = 'none', stroke = navy, w = 3) =>
    `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
  const box = (x, y, w, h, r, fill, stroke = navy) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`;
  const dot = (x, y, r, fill, stroke = 'none') =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`;
  const star = (x, y, z = 1, c = paper) =>
    `<g transform="translate(${x} ${y}) scale(${z})">` +
    path('M0-10Q1-1 9 0Q1 1 0 10Q-1 1-9 0Q-1-1 0-10', c, 'none') +
    '</g>';
  const group = (transform, art) => '<g transform="' + transform + '">' + art + '</g>';
  const stroke = (d, c = navy, w = 3) => path(d, 'none', c, w);
  const moon = (x, y, scale) =>
    group(
      `translate(${x} ${y}) scale(${scale})`,
      path('M6-18A19 19 0 1 0 18 9Q-3 9 6-18Z', gold, navy, 2)
    );
  const book = (x, y, w, c) =>
    box(x, y, w, 13, 5, c) + stroke(`M${x + 8} ${y + 6.5}h${w - 10}`, paper, 5);
  const eye = (x, y) =>
    dot(x, y, 13, paper, navy) + dot(x, y, 7, navy) + dot(x + 2, y - 3, 2, paper);
  const sprout =
    stroke('M64 78Q57 54 76 37', paper, 4) +
    path('M61 64Q35 67 32 41Q59 41 61 64Z', mint) +
    path('M64 51Q65 23 94 26Q91 50 64 51Z', gold);
  const feather =
    path('M38 88Q42 31 94 27L87 49L75 54L85 55L70 70L59 70L62 74Z', paper) +
    stroke('M33 97L78 42', coral, 4);
  const flame =
    path('M65 22Q93 38 78 58L91 48C111 81 82 105 54 97Q24 86 38 54L46 63Q42 43 65 22Z', coral) +
    path('M63 50Q65 66 77 73Q78 96 60 94Q38 89 63 50Z', gold);
  const skyPin = (maker, part) => {
    const sky = [
      moon(67, 39, 0.88) + star(41, 39, 0.65) + star(88, 30, 0.5),
      dot(64, 51, 18, gold) +
        stroke('M35 46L28 45M43 34L37 28M64 26V19M85 34L91 28M93 46L100 45', paper),
      dot(73, 37, 16, gold) + path('M27 46Q27 39 35 39Q41 22 54 36Q65 37 65 46Z', paper),
      path('M67 17L73 31L89 33L77 43L80 57L67 49L54 57L57 43L46 33L61 31Z', gold) +
        star(38, 43, 0.6) +
        star(91, 27, 0.6),
    ][part];
    const cat =
      path('M33 89L39 73L35 51L48 59Q55 56 60 59L72 51L69 76L75 91Z', navy, paper, 2) +
      dot(45, 68, 3, gold) +
      dot(59, 68, 3, gold) +
      stroke('M41 79Q55 82 63 78', coral, 4);
    const device = maker
      ? path('M52 92L59 69H99L92 92Z', blue) + star(76, 81, 0.73) + stroke('M33 94H92', paper, 4)
      : stroke('M83 65L74 92M83 65L92 92', paper, 4) +
        group(
          'rotate(-22 80 64)',
          box(62, 58, 42, 13, 3, part === 3 ? lilac : mint) + box(93, 54, 10, 21, 3, coral)
        );
    return sky + cat + device;
  };
  // Each illustration fits the round inset centred at (64,60).
  const drawings = {
    cloud: () =>
      path('M42 85C14 83 18 50 40 50C42 19 83 17 89 50C112 49 118 83 90 85Z', paper) +
      path('M29 69Q32 78 42 78H91Q98 77 102 69Q100 83 90 83H41Q31 82 29 69Z', mint, 'none') +
      stroke('M49 53L38 62L49 70M79 53L90 62L79 70M69 44L59 75', navy, 5) +
      star(85, 31, 0.95, gold) +
      star(39, 93, 0.58),
    tree: () =>
      dot(46, 60, 19, mint, navy) +
      dot(80, 57, 21, coral, navy) +
      dot(57, 40, 17, gold, navy) +
      dot(74, 43, 11, paper, navy) +
      stroke('M64 92V54M64 73L45 58M65 65L81 53', navy, 9) +
      stroke('M64 92V54M64 73L45 58M65 65L81 53', paper, 4) +
      path('M37 92Q62 78 91 92Q66 107 37 92Z', mint) +
      star(36, 37, 0.62),
    owl: () =>
      moon(83, 37, 0.83) +
      path('M30 38L50 45Q65 38 79 45L97 38L92 69Q91 97 63 98Q34 96 34 69Z', lilac) +
      eye(49, 60) +
      eye(79, 60) +
      path('M59 72L64 80L69 72Z', gold) +
      stroke('M46 78L51 84L56 79M72 79L77 84L82 78'),
    rocket: () =>
      group(
        'rotate(35 64 60)',
        path('M50 65Q29 69 36 96L56 82H72L92 96Q99 69 78 65Z', coral) +
          path('M55 81Q54 93 64 105Q74 93 73 81Z', gold) +
          path('M48 79Q37 40 64 16Q91 40 80 79Z', paper) +
          path('M49 39Q53 27 64 16Q75 26 79 39Z', coral) +
          dot(64, 57, 10, blue, navy) +
          dot(61, 54, 3, paper)
      ) + star(32, 43, 0.72),
    poet: () =>
      moon(46, 39, 0.86) +
      group('translate(10 -5)', feather) +
      stroke('M27 80L34 86L27 92M40 92H58', mint, 4) +
      star(78, 26, 0.64),
    bot: () =>
      stroke('M64 42V29', paper, 4) +
      dot(64, 25, 6, coral, navy) +
      box(24, 54, 80, 18, 7, gold) +
      box(32, 39, 64, 51, 15, paper) +
      box(39, 48, 50, 25, 11, navy) +
      stroke('M53 57V64M75 57V64', mint, 5) +
      stroke('M59 80Q64 85 69 80') +
      star(95, 39, 0.8, gold),
    sprint: () => flame + stroke('M29 49L24 41M89 35L95 27M31 64L22 60', paper) + star(79, 80, 0.6),
    island: () =>
      dot(76, 49, 22, gold) +
      path('M33 83Q60 64 96 83Z', paper) +
      stroke('M58 78Q62 59 48 41', navy, 9) +
      stroke('M58 78Q62 59 48 41', coral, 4) +
      path(
        'M48 39Q60 20 82 37L57 42Q74 43 76 58L49 45Q38 47 28 64Q24 41 39 40L28 34Q37 27 48 39Z',
        mint
      ) +
      stroke('M33 90Q43 84 53 90T73 90T93 90', mint, 4),
    lens: () =>
      box(30, 33, 63, 51, 6, paper) +
      stroke('M31 46H92') +
      dot(38, 40, 2, coral) +
      dot(45, 40, 2, blue) +
      stroke('M79 76L94 91', navy, 11) +
      stroke('M79 76L94 91', coral, 6) +
      dot(67, 66, 19, mint, navy) +
      star(67, 65, 1.2, navy),
    thesis: () =>
      book(38, 80, 55, coral) +
      book(33, 67, 60, mint) +
      box(45, 40, 38, 21, 5, blue) +
      path('M22 39L64 23L106 39L64 55Z', gold) +
      stroke('M96 44V67', paper, 3) +
      dot(96, 70, 4, coral),
    bridge: () =>
      dot(64, 45, 18, coral) +
      stroke('M25 74H103M39 38V84M89 38V84', paper, 5) +
      stroke('M23 64Q38 55 39 38Q64 90 89 38Q91 52 105 64M53 57V73M75 57V73', gold) +
      stroke('M41 92Q49 85 57 92T73 92T89 92', mint, 4),
    metronome: () =>
      path('M36 93L53 25H73L92 93Z', coral) +
      path('M49 76L57 33H69L76 76Z', paper) +
      stroke('M62 81L89 29', navy, 5) +
      dot(81, 44, 7, gold, navy) +
      stroke('M53 84H73') +
      star(37, 41, 0.64),
    shelf: () =>
      box(31, 43, 16, 45, 3, coral) +
      box(47, 30, 18, 58, 3, gold) +
      group('rotate(-16 85 81)', box(78, 37, 15, 51, 3, mint) + stroke('M80 45H91M80 77H91')) +
      stroke('M31 91H97', paper, 5) +
      stroke('M36 51H42M52 40H60M52 47H60') +
      star(88, 28, 0.6),
    quill: () => feather + stroke('M51 92H89', paper, 4) + star(37, 38, 0.98, gold),
    projector: () =>
      stroke('M64 68V94M64 80L49 96M64 80L79 96', paper, 5) +
      box(30, 35, 68, 43, 4, paper) +
      box(25, 28, 78, 9, 4, coral) +
      path('M56 45V70L78 57Z', mint) +
      star(98, 65, 0.8, gold),
    prompt: () =>
      box(26, 32, 76, 56, 9, mint) +
      box(26, 32, 76, 15, 6, paper) +
      dot(37, 40, 3, coral) +
      dot(46, 40, 3, gold) +
      dot(55, 40, 3, blue) +
      stroke('M42 56L52 65L42 74M61 74H77', navy, 5) +
      star(92, 84, 0.9),
    palette: () =>
      path('M31 78C11 38 67 9 93 42Q112 63 88 70Q69 66 73 82C88 107 39 99 31 78Z', paper) +
      dot(46, 53, 7, coral) +
      dot(63, 40, 6, gold) +
      dot(80, 50, 7, mint) +
      dot(45, 73, 7, blue) +
      dot(62, 80, 5, navy) +
      star(87, 81, 0.83),
    journal: () =>
      group(
        'rotate(-12 64 60)',
        box(34, 27, 54, 66, 5, gold) +
          box(39, 27, 49, 62, 3, paper) +
          stroke('M50 45H76M50 56H73M50 67H61', blue) +
          path('M64 27V40L71 35L78 40V27Z', coral)
      ) + group('rotate(26 83 66)', path('M77 38H89V85L83 96L77 85Z', mint) + stroke('M78 80H88')),
    coffee: () =>
      path('M81 53Q110 46 98 65Q94 73 82 72', paper) +
      path('M29 47H87Q88 88 58 87Q31 87 29 47Z', gold) +
      stroke('M43 90H89', paper, 5) +
      stroke('M51 38Q58 34 52 28M65 38Q72 34 66 26', paper, 3) +
      star(58, 64, 1.15, coral),
    lantern: () =>
      stroke('M53 34Q57 13 73 26L76 34M64 88V99M58 91V96M70 91V96', gold) +
      box(46, 31, 36, 56, 4, paper) +
      box(34, 39, 60, 40, 15, coral) +
      path('M64 39Q39 58 64 79Q89 58 64 39Z', gold) +
      star(64, 59, 0.8) +
      star(94, 33, 0.56),
    tent: () =>
      moon(85, 34, 0.72) +
      path('M21 84L50 37L79 84Z', gold) +
      path('M50 37L74 38L105 84H79Z', coral) +
      path('M38 84L50 61L62 84Z', navy) +
      stroke('M35 90H93', mint, 4) +
      star(51, 26, 0.56),
    compass: () =>
      dot(64, 60, 34, paper, navy) +
      dot(64, 60, 26, blue, navy) +
      path('M44 80L57 52L84 40L71 68Z', coral) +
      path('M44 80L57 52L71 68Z', paper) +
      dot(64, 60, 5, gold, navy) +
      stroke('M64 28V34M64 86V92M32 60H37M91 60H96'),
    kite: () =>
      path('M38 50L73 23L94 54L61 81Z', paper) +
      path('M73 23L61 81L38 50Z', coral) +
      path('M38 50L94 54L61 81Z', gold) +
      stroke('M73 24L61 81') +
      stroke('M61 81Q60 98 44 88T30 81', mint, 3) +
      star(96, 38, 0.57),
    seed: () =>
      sprout +
      path('M37 70H90L82 93H46Z', coral) +
      box(34, 66, 60, 9, 3, gold) +
      star(41, 32, 0.75),
  };
  const time = /^(maker|scout)([0-3])$/.exec(id);
  const emblem = time ? skyPin(time[1] === 'maker', Number(time[2])) : drawings[id]();
  const stars = ['普通', '稀有', '史诗', '传说'].indexOf(tier) + 1;
  const gems = Array.from({ length: stars }, (_, i) =>
    star(64 + (i - (stars - 1) / 2) * 10, 109, 0.49, navy)
  ).join('');
  return (
    '<g stroke-linecap="round" stroke-linejoin="round">' +
    path('M32 87L22 127L42 119L54 133L64 106L74 133L86 119L106 127L96 87Z', coral) +
    path('M38 100L33 118L43 114L50 122L56 104M90 100L95 118L85 114L78 122L72 104', gold, 'none') +
    dot(64, 61, 56, trim, navy) +
    dot(64, 60, 48, field, navy) +
    stroke('M20 34Q30 14 55 10', paper, 3) +
    stroke('M77 110Q98 105 110 82', navy, 2) +
    star(29, 64, 0.45) +
    star(90, 87, 0.4) +
    emblem +
    box(38, 102, 52, 14, 7, trim) +
    gems +
    star(108, 22, 0.98) +
    star(15, 82, 0.72, trim) +
    '</g>'
  );
}
