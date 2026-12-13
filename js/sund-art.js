/* Í sund: Kóli and his inflatable duck are the same drawing on the menu
   and in the pool. Everything in the distance stays still as they bob. */
(function () {
  'use strict';

  function swimmer() {
    return '<path d="M12 118 Q33 88 93 92 Q148 92 174 114 L146 139 H28Z" fill="#FFE472"/>' +
      '<ellipse cx="92" cy="112" rx="57" ry="12" fill="#E59C2C"/>' +
      // Body and waving paw behind the head.
      '<path d="M54 120 Q53 79 90 83 Q128 80 131 121Z" fill="#8999AA"/>' +
      '<path d="M69 121 Q72 94 93 96 Q113 97 114 121Z" fill="#DCE2E6"/>' +
      '<path d="M69 99 Q45 94 34 71 L14 77 Q26 116 64 118Z" fill="#94A4B3"/>' +
      '<g transform="rotate(-18 21 70)"><rect x="7" y="52" width="28" height="33" rx="14" fill="#AEB8C1"/>' +
      '<ellipse cx="20" cy="71" rx="7" ry="6" fill="#F3C1CB"/><path d="M14 62v1m6-4v1m6 2v1" stroke="#F3C1CB" stroke-width="4" stroke-linecap="round"/></g>' +
      '<g transform="translate(30 -3) rotate(-6 60 68)">' + KL_ART.koala(120) +
      '<path d="M51 89 Q60 91 69 89 C68 103 52 103 51 89Z" fill="#76384B"/><path d="M54 97 Q60 93 66 97 Q60 102 54 97" fill="#FF879B"/>' +
      // Goggles pushed up onto his forehead.
      '<path d="M24 39 Q60 30 96 39" stroke="#464889" stroke-width="7" fill="none" stroke-linecap="round"/>' +
      '<g stroke="#444982" stroke-width="4" fill="#4DC9E4">' +
      '<rect x="30" y="24" width="26" height="18" rx="8" transform="rotate(-10 43 33)"/>' +
      '<rect x="64" y="24" width="26" height="18" rx="8" transform="rotate(10 77 33)"/></g>' +
      '<path d="M36 36l7-7m1 6 5-6m21 6 7-7m1 8 5-6" fill="none" stroke="#DBFBFF" stroke-width="3.5" stroke-linecap="round"/></g>' +
      // The front lip hides Kóli's tummy. The duck faces the ice-cream stand.
      '<path d="M5 98 Q18 111 42 110 Q94 119 144 106 L176 104 Q186 138 156 146 Q102 161 39 147 Q7 141 5 98Z" fill="#F8AF23"/>' +
      '<path d="M5 98 Q21 109 40 104 Q86 117 141 104 C150 96 129 75 153 61 C174 50 193 69 186 91 Q182 104 177 118 Q168 142 101 144 Q9 146 5 98Z" fill="#FFDA38"/>' +
      '<path d="M141 118 Q118 140 81 129 Q71 124 72 117 Q84 120 98 116 Q119 110 141 118Z" fill="#F6AC22"/>' +
      '<path d="M138 116 Q118 134 84 126 L77 119 Q92 121 105 115 Q121 110 138 116Z" fill="#FFE879"/>' +
      '<path d="M171 85 Q180 83 198 88 Q196 101 174 98 Q165 97 171 85Z" fill="#F68435"/>' +
      '<path d="M170 86 Q176 89 198 88 Q197 93 180 93 Q169 93 170 86Z" fill="#FFAB44"/>' +
      '<circle cx="169" cy="77" r="5.6" fill="#393C56"/><circle cx="171" cy="75" r="1.8" fill="#fff"/>' +
      '<ellipse cx="155" cy="90" rx="6" ry="4" fill="#FD9964"/>' +
      '<path d="M148 74 Q150 67 159 65 M29 117 Q37 121 46 120" stroke="#FFF7AC" fill="none" stroke-linecap="round" stroke-width="5"/>' +
      '<rect x="110" y="98" width="27" height="18" rx="9" fill="#AEB8C1" transform="rotate(-8 123 107)"/>' +
      '<path d="M118 110v5m8-6v5" stroke="#8293A4" stroke-width="2.5" stroke-linecap="round"/>';
  }

  function icon() {
    return '<svg width="96" height="84" viewBox="0 0 200 162" aria-hidden="true">' + swimmer() + '</svg>';
  }

  function slide() {
    return '<g stroke-linecap="round" stroke-linejoin="round" fill="none">' +
      '<path d="M49 103V34Q49 21 63 21H74Q86 21 86 37V103M160 73V116" stroke="#478EA4" stroke-width="7"/>' +
      '<path d="M49 50H85M49 64H85M49 78H85M49 92H85" stroke="#FFF5D9" stroke-width="5"/>' +
      '<path d="M39 37H86C129 37 178 29 167 57C159 78 100 61 114 94C123 117 166 119 206 121" stroke="#DB5254" stroke-width="31"/>' +
      '<path d="M39 32H86C129 32 178 24 167 52C159 73 100 56 114 89C123 112 166 114 206 116" stroke="#FF8558" stroke-width="27"/>' +
      '<path d="M39 28H86C129 28 178 20 167 48C159 69 100 52 114 85C123 108 166 110 206 112" stroke="#FFBA4D" stroke-width="14"/>' +
      '<path d="M42 24H95M129 22Q146 22 152 24M109 73Q102 91 132 102M147 107L168 109" stroke="#FFE7A3" stroke-width="4"/>' +
      '<path d="M47 24V10H82V24M64 10V24" stroke="#397C98" stroke-width="4"/>' +
      '<ellipse cx="207" cy="119" rx="10" ry="14" fill="#D74D51"/>' +
      '<path d="M203 118Q222 114 232 140L202 139Q212 133 203 118" fill="#77E5EE"/>' +
      '<path d="M204 118Q222 114 230 137" stroke="#DDFEFF" stroke-width="4"/>' +
      '<path d="M182 144 Q188 130 204 136 Q196 130 193 122 Q206 124 213 135 Q223 122 236 126 Q233 128 231 135 Q245 128 258 138 Q229 147 182 144Z" fill="white"/>' +
      '<path d="M183 145Q209 148 245 143" stroke="#ACFAF6" stroke-width="5"/>' +
      '<path d="M235 116l5-6m-15 4 2-9m18 18 5-2" stroke="white" stroke-width="5"/></g>';
  }

  function kiosk() {
    var stripes = '';
    for (var i = 0; i < 9; i++) {
      var x = 14 * i;
      stripes += '<path transform="translate(' + x + ')" d="M' + (15 - i * 3) + ' 0h11L14 18v4a7 7 0 0 1-14 0v-4Z" fill="' + (i % 2 ? '#FFF3D6' : '#F35E57') + '"/>';
    }
    return '<g transform="translate(567 27)">' +
      '<path d="M8 16h110v66H8Z" fill="#F7AD53"/><path d="M14 22h98v39H14Z" fill="#387C8D"/>' +
      '<path d="M14 22H112V33H14Z" fill="#30617C"/><path d="M14 61L46 32H26L14 43Z" fill="#4995A5"/>' +
      '<path d="M7 67h112v14H7Z" fill="#FFDB84"/><path d="M20 70v10m17-10v10m17-10v10m17-10v10m17-10v10m17-10v10" stroke="#FDB95D" stroke-width="3"/>' +
      '<rect x="2" y="58" width="122" height="10" rx="4" fill="#DE7655"/><rect x="2" y="58" width="122" height="5" rx="2.5" fill="#FFF2D6"/>' +
      // Ice creams and two cups with bent straws.
      '<path d="M22 44h14l-7 15Z M42 44h14l-7 15Z" fill="#FDBE66"/>' +
      '<circle cx="29" cy="42" r="8" fill="#FFA6BE"/><circle cx="49" cy="42" r="8" fill="#A8EAD4"/>' +
      '<path d="M80 49V36L86 33M98 49V36L104 33" stroke="#FFF6DF" stroke-width="3" fill="none"/>' +
      '<path d="M73 42H87L85 58H75Z" fill="#FFB825"/><path d="M91 42H105L103 58H93Z" fill="#FD6A7B"/>' +
      '<path d="M72 42H88M90 42H106" stroke="#fff" stroke-width="3"/>' +
      '<path d="M15 0H111L126 18V23H0V18Z" fill="#FFF3D6"/>' + stripes +
      '<path d="M0 18H126" stroke="#B83740" stroke-width="3" opacity=".23"/>' +
      '<path d="M13 1H113" stroke="#DB4D4C" stroke-width="5" stroke-linecap="round"/>' +
      '<g transform="rotate(14 63 0)"><path d="M53 -7H73L63 15Z" fill="#F6B550" stroke="#C7743C" stroke-width="2"/>' +
      '<path d="M56-3l11 9m2-9-10 9" stroke="#D6883B" stroke-width="2"/>' +
      '<path d="M50-7a13 13 0 0 1 26 0q1 7-6 4q-5 5-10 0q-8 4-10-4Z" fill="#FFACCC" stroke="#FFF3D6" stroke-width="3"/>' +
      '<circle cx="64" cy="-19" r="4" fill="#DF4157"/></g></g>';
  }

  function scene() {
    var tiles = '', flags = '';
    for (var x = 2; x < 760; x += 22) tiles += '<rect x="' + x + '" y="110" width="18" height="6" rx="1"/>';
    ['#F76157', '#FFC43D', '#7663B3', '#3CAF92', '#F76157'].forEach(function (c, i) {
      flags += '<path transform="translate(' + (465 + i * 21) + ' ' + (18 - Math.pow(i - 2, 2) * 2) + ') rotate(' + (i * -10 + 20) + ')" d="M-8 0H8L0 15Z" fill="' + c + '"/>';
    });
    return '<svg width="100%" viewBox="0 0 760 182" aria-hidden="true" style="display:block">' +
      '<rect width="760" height="182" fill="#9FE3F9"/>' +
      '<circle cx="252" cy="36" r="29" fill="#FFF3B5"/><circle cx="252" cy="36" r="23" fill="#FFD052"/>' +
      '<path d="M162 55Q162 40 179 41C181 19 218 16 222 41Q242 36 245 55ZM429 53Q429 38 448 40C451 22 477 25 480 42Q496 39 500 53Z" fill="#FFFCF2"/>' +
      '<path d="M0 65Q65 26 162 89L272 40 340 78 412 51 482 78 525 50 603 78Q698 11 760 49V118H0Z" fill="#71C3CC"/>' +
      '<path d="M229 59L272 40 301 56 279 53 273 60 258 53Z M497 68L525 50 563 64 535 60 529 65 521 60Z" fill="#D6F1F6"/>' +
      '<path d="M0 76Q62 44 159 77T344 78Q432 53 501 79T684 67Q742 46 760 58V114H0Z" fill="#95D976"/>' +
      '<path d="M0 70Q41 75 58 99Q85 63 130 96Q171 74 223 97Q287 67 331 99Q371 78 450 95Q515 68 563 94Q662 71 702 94Q725 56 760 72V111H0Z" fill="#4AB28A"/>' +
      '<path d="M444 0Q497 36 568 0" stroke="#4987A1" stroke-width="2" fill="none"/>' + flags +
      '<path d="M0 100H760V120H0Z" fill="#FFE2AA"/><path d="M0 108H760V120H0Z" fill="#FFF4D9"/>' +
      '<g fill="#7ACBD9">' + tiles + '</g>' + kiosk() +
      '<path d="M0 117H760V182H0Z" fill="#32C6DA"/>' +
      '<path d="M0 122Q72 115 131 131T282 123T457 130T613 121T760 127V182H0Z" fill="#5EE0E1"/>' +
      '<path d="M0 162Q72 147 159 161T365 159T553 162T760 152V182H0Z" fill="#26B8D5"/>' +
      '<g stroke-linecap="round" fill="none"><path d="M16 130h27m51 3h29m127-5h33m190 4h39m21-6h23m56 2h49m44 8h29M8 165h29m91 5h53m44-11h38m208-4h52m56 11h34m28-7h53" stroke="#B3FAF2" stroke-width="4"/>' +
      '<path d="M82 141h30m34 13h42m101 11h29m166 7h39m85-32h33m76 32h33" stroke="#159CC1" stroke-width="5"/></g>' +
      slide() +
      // A striped ball and the handrails at the far side of the pool.
      '<g transform="translate(61 145) rotate(25)"><circle r="23" fill="#FFF9DF"/>' +
      '<path d="M-10-9 Q-2-26 13-19 A23 23 0 0 1 23 0 Q15-12-10-9M-10-9Q-25-3-18 14A23 23 0 0 1-21-9Q-16-12-10-9" fill="#FB6159"/>' +
      '<path d="M-10-9Q14-6 19 13A23 23 0 0 1 0 23Q3 6-10-9" fill="#FFBE33"/><circle cx="-10" cy="-9" r="5.5" fill="#FFF9DF"/></g>' +
      '<path d="M35 162Q56 169 89 160" fill="none" stroke="#D9FFFE" stroke-width="5" stroke-linecap="round"/>' +
      '<g stroke-linecap="round" fill="none"><path d="M700 109V93a12 12 0 0 1 24 0v39M730 109V93a12 12 0 0 1 24 0v39" stroke="#558FAC" stroke-width="7"/>' +
      '<path d="M724 116h30m-30 12h30" stroke="#C7EBEF" stroke-width="5"/></g>' +
      '<ellipse cx="373" cy="164" rx="103" ry="12" fill="#119FB9"/>' +
      '<g transform="translate(280 12)"><g class="sund-float">' + swimmer() + '</g></g>' +
      '<path d="M285 157Q295 164 322 166 M412 173Q453 170 463 159" stroke="#CCFFFA" stroke-width="5" fill="none" stroke-linecap="round"/>' +
      '<path class="sund-glint" d="M122 143l3 8 7 2-7 2-3 8-2-8-7-2 7-2Z M544 132l3 9 9 3-9 3-3 9-3-9-9-3 9-3Z M683 134l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="white"/></svg>';
  }

  // The same faces appear on the price list, in the queue and on the receipt.
  // Shape, height and clothing distinguish the two fares even without colour.
  function face(y, skin) {
    return '<g transform="translate(0 ' + y + ')">' +
      '<g fill="' + skin + '"><circle cx="23" cy="3" r="5"/><circle cx="65" cy="3" r="5"/><rect x="22" y="-19" width="44" height="41" rx="19"/></g>' +
      '<path d="M35 1v2m18-2v2" stroke="#413047" stroke-width="4.6" stroke-linecap="round"/>' +
      '<path d="M40 11q4 5 8 0" fill="none" stroke="#813E46" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M29 8h4m22 0h4" stroke="#EF766B" stroke-width="4" stroke-linecap="round" opacity=".65"/></g>';
  }
  var ITEMS = {
    adult: '<path d="M14 88V76q0-24 30-24t30 24v12z" fill="#2769AF"/>' +
      '<path d="M15 72h58v6H15zM20 61h48l4 5H16z" fill="#86D9F3"/>' +
      '<rect x="36" y="46" width="16" height="16" rx="7" fill="#C67B47"/>' + face(35, '#E99B62') +
      '<path d="M23 39Q13 24 22 17Q21 9 32 9C37 1 50 2 55 6Q70 3 68 18Q77 24 65 39L62 22Q43 30 31 21L26 27Z" fill="#493346"/>' +
      '<g fill="none" stroke="#233955" stroke-width="2.6"><circle cx="34" cy="37" r="8"/><circle cx="54" cy="37" r="8"/><path d="M42 35h4"/></g>',
    child: '<path d="M22 88V76q2-13 22-13t22 13v12z" fill="#F25B57"/>' +
      '<path d="M44 74l3 5 6 1-4 4 1 4H38l1-4-4-4 6-1z" fill="#FFF6C2"/>' +
      '<g fill="#FFBB29"><rect x="12" y="72" width="16" height="16" rx="6"/><rect x="60" y="72" width="16" height="16" rx="6"/></g>' +
      face(48, '#FFCCA0') +
      '<path d="M20 46Q14 31 28 25Q42 17 58 26Q71 30 68 46L61 38Q55 43 49 37Q39 46 32 37Z" fill="#96492C"/>' +
      '<path d="M19 38Q19 17 43 18Q67 17 68 38Z" fill="#F85B52"/><path d="M17 37Q42 30 73 38" stroke="#B83C48" fill="none" stroke-width="6" stroke-linecap="round"/>' +
      '<path d="M29 29q3-5 9-5" fill="none" stroke="#FFBE8F" stroke-width="4" stroke-linecap="round"/>',
    ice: '<path d="M24 43L44 88 64 43Z" fill="#FFBF59" stroke="#CB7333" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M32 61l18-13M37 73l20-15M56 61L38 48M51 73L31 58" stroke="#CB7333" stroke-width="2.5"/>' +
      '<path d="M18 45Q19 22 44 24Q69 22 70 45Q68 57 57 50Q47 59 38 51Q32 61 26 52Q18 53 18 45Z" fill="#824635"/>' +
      '<path d="M22 33Q17 8 44 8Q69 8 66 31Q73 43 57 40Q49 48 41 39Q33 44 29 38Q20 41 22 33Z" fill="#FF7D9F"/>' +
      '<path d="M30 25q3-8 12-9" stroke="#FFDBDF" fill="none" stroke-linecap="round" stroke-width="5"/><path d="M47 25l3 3m6-10-2 4M32 31l4-1" stroke="#FFEA7A" stroke-linecap="round" stroke-width="3"/>',
    pop: '<g fill="#FFDF78" stroke="#E79924" stroke-width="2.8" stroke-linejoin="round">' +
      '<path d="M19 45Q4 32 18 25Q16 10 32 15Q42 0 52 15Q70 9 69 25Q84 29 70 46Z"/>' +
      '<path d="M27 33Q24 23 35 23Q44 13 48 26Q62 19 63 32" fill="#FFF3AD"/></g>' +
      '<path d="M13 34H75L66 86H22Z" fill="#E44250"/><path d="M24 34h10l4 52H30zm30 0h10l-6 52h-8z" fill="#FFFAE5"/>' +
      '<rect x="11" y="32" width="66" height="8" rx="4" fill="#B83746"/><circle cx="44" cy="60" r="14" fill="#FFDF78"/>' +
      '<path d="M44 49l3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z" fill="#E44250"/>',
    juice: '<path d="M17 24H71L63 85H25Z" fill="#D2F6F9" stroke="#2487AB" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M21 39Q34 34 47 39T67 39L61 82H27Z" fill="#FFA727"/>' +
      '<path d="M44 46l9-35 16-6" fill="none" stroke="#EC525C" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="24" cy="25" r="14" fill="#FFCE41" stroke="#EE8D1C" stroke-width="3"/>' +
      '<path d="M12 25h24M18 15l12 20M18 35l12-20" stroke="#FFF7D6" stroke-width="2.5"/>' +
      '<path d="M32 49l2 20" stroke="white" opacity=".65" stroke-width="5" stroke-linecap="round"/><circle cx="51" cy="65" r="6" fill="#FFD449"/>',
    wallet: '<rect x="12" y="28" width="65" height="50" rx="9" fill="#274A80"/><g stroke="#DB8518" fill="#FFD352" stroke-width="3">' +
      '<circle cx="32" cy="27" r="17"/><circle cx="55" cy="20" r="16"/></g>' +
      '<path d="M52 12l-3 6m12-5-8 14" stroke="#FFF8BC" stroke-linecap="round" stroke-width="4"/>' +
      '<rect x="7" y="36" width="68" height="47" rx="9" fill="#5E73CA"/><path d="M14 45v22q0 8 7 8h37" fill="none" stroke="#BBC9FC" stroke-dasharray="4 4" stroke-width="2.5"/>' +
      '<rect x="48" y="49" width="35" height="21" rx="8" fill="#394B91"/><circle cx="60" cy="59" r="5" fill="#FFD352"/>'
  };
  function item(id) {
    return '<svg viewBox="0 0 88 94" width="64" height="68" aria-hidden="true">' + ITEMS[id] + '</svg>';
  }

  window.KL_POOL_ART = { scene: scene, icon: icon, item: item };
})();
