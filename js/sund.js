/* Í sund / Badeland. A price list works both ways. First find the cost of
   a pictured order. Then work backwards from a purse to any order that fits. */
(function () {
  'use strict';

  var A = KL_POOL_ART;
  var PRICES = {
    gate: { adult: 20, child: 5 },
    hut:  { adult: 25, child: 10 },
    shop: { ice: 8, pop: 5, juice: 12 }
  };
  function label(key) { return KL.t('sund.' + key); }
  function money(n) { return n + ' kr.'; }
  function clip(n) { return 'sund.kr.' + n; }
  function sum(place, items) {
    return items.reduce(function (s, id) { return s + PRICES[place][id]; }, 0);
  }

  // Draw distinct orders of increasing size. Repeated pictures each cost
  // their own unit price, even when two cones look exactly alike.
  function orders(place, groups, count) {
    var ids = Object.keys(PRICES[place]);
    return KL.sample(groups, count).map(function (group) {
      var items = [];
      group.forEach(function (n, i) {
        for (var k = 0; k < n; k++) items.push(ids[i]);
      });
      return { place: place, items: items, total: sum(place, items) };
    });
  }
  function visitors(place) {
    return orders(place, [[1, 1]], 1)
      .concat(orders(place, [[2, 1], [1, 2], [0, 3]], 1),
              orders(place, [[1, 3], [2, 2], [3, 1], [0, 4]], 2),
              orders(place, [[3, 2], [2, 3], [1, 4]], 1));
  }
  function spend(place, amounts, count) {
    return KL.sample(amounts, count).sort(function (a, b) { return a - b; }).map(function (n) {
      return { place: place, items: [], total: n };
    });
  }
  function makeQuestions(level) {
    if (level === 'tickets') return visitors('gate').concat(visitors('hut'));
    if (level === 'snacks') {
      return orders('shop', [[1,1,0], [1,0,1], [0,1,1], [2,0,0], [0,0,2]], 3)
        .concat(orders('shop', [[2,1,0], [1,2,0], [2,0,1], [0,1,2], [1,1,1], [1,0,2]], 3),
                orders('shop', [[2,2,0], [2,0,2], [1,2,1], [2,1,1], [1,1,2]], 2),
                orders('shop', [[2,2,1], [2,1,2], [1,2,2], [3,1,1]], 2));
    }
    // Each budget has at least two solutions. At the gate one adult can
    // replace four children. At the kiosk an ice cream and juice cost 20.
    return spend('gate', [20, 25, 30, 35, 40, 45], 3)
      .concat(spend('hut', [50, 60, 70, 75, 80, 85, 90, 95], 2),
              spend('shop', [20, 25, 30, 35, 40, 45, 50, 55, 60, 65], 4),
              spend(KL.randInt(0, 1) ? 'hut' : 'shop', [100], 1));
  }

  function board(q, prompt, exact) {
    var prices = PRICES[q.place];
    prompt.classList.add('sund-prompt');
    prompt.innerHTML = '<div class="sund-board" data-place="' + q.place + '">' +
      '<div class="sund-scene">' + A.scene() + '</div>' +
      '<div class="sund-sign"><strong>' + label(q.place) + '</strong>' +
      (exact ? '<span class="sund-budget" data-value="' + q.total + '">' + A.item('wallet') +
        label('budget') + ' <b>' + money(q.total) + '</b></span>' : '') + '</div>' +
      '<div class="sund-rates' + (exact ? ' sund-edit' : '') + '">' +
      Object.keys(prices).map(function (id) {
        var name = label(id);
        function step(op, mark) {
          return '<button type="button" class="sund-' + op + '" data-item="' + id + '" aria-label="' +
            label(op) + ' · ' + name + '"' + (op === 'minus' ? ' disabled' : '') + '>' + mark + '</button>';
        }
        return '<div class="sund-rate">' +
          '<button type="button" class="sund-price" data-item="' + id + '">' + A.item(id) +
          '<span>' + name + '<b>' + money(prices[id]) + '</b></span></button>' +
          (exact ? '<div class="sund-step">' + step('minus', '−') +
            '<span class="sund-qty" data-item="' + id + '">0</span>' + step('plus', '+') + '</div>' : '') + '</div>';
      }).join('') + '</div></div>' +
      '<div class="sund-order"></div><div class="sund-note" role="status"></div>';
    prompt.querySelectorAll('.sund-price').forEach(function (btn) {
      btn.addEventListener('click', function () {
        KL.replay(btn.querySelector('svg'), 'sund-hop');
        KL.say([clip(prices[btn.dataset.item])]);
      });
    });
  }

  // Tapping a picture uncovers just its price. A missed answer uncovers
  // every price, leaving the sum for the child to finish.
  function bill(q, prompt, choices) {
    var order = prompt.querySelector('.sund-order');
    var note = prompt.querySelector('.sund-note');
    note.textContent = label('tap');
    function uncover(btn) {
      var price = PRICES[q.place][btn.dataset.item];
      btn.classList.add('shown');
      btn.querySelector('b').textContent = price;
      btn.setAttribute('aria-label', label(btn.dataset.item) + ' · ' + money(price));
    }
    q.items.forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.item = id;
      b.setAttribute('aria-label', label(id));
      b.innerHTML = A.item(id) + '<b>?</b>';
      b.addEventListener('click', function () {
        uncover(b);
        KL.replay(b.querySelector('svg'), 'sund-hop');
        KL.say([clip(PRICES[q.place][id])]);
      });
      order.appendChild(b);
    });
    var offsets = q.place === 'shop' ? [-8, -5, -4, -1, 1, 4, 5, 8] : [-20, -10, -5, 5, 10, 20];
    var pool = offsets.map(function (d) { return q.total + d; }).filter(function (n) { return n > 0 && n <= 100; });
    choices.classList.add('sund-answers');
    return KL.pickDistinct(pool, q.total, 4).map(function (n) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'answer';
      btn.dataset.value = n;
      btn.innerHTML = n + ' <small>kr.</small>';
      choices.appendChild(btn);
      return { el: btn, isCorrect: n === q.total, speechParts: [clip(q.total)],
        onTap: function (correct) {
          order.querySelectorAll('button').forEach(uncover);
          note.textContent = q.items.map(function (id) { return PRICES[q.place][id]; }).join(' + ') +
            ' = ' + (correct ? money(q.total) : '?');
        } };
    });
  }

  function basket(q, prompt, choices) {
    var rates = PRICES[q.place], ids = Object.keys(rates);
    var counts = {}, total = 0;
    var order = prompt.querySelector('.sund-order'), note = prompt.querySelector('.sund-note');
    choices.className = 'answers sund-actions';
    choices.innerHTML = '<button type="button" class="answer sund-check">' + label('check') + '</button>';
    var answer = { el: choices.firstChild, retryable: true, speechParts: [clip(q.total)],
      isCorrect: function () { return total === q.total; },
      onTap: function (correct) {
        answer.hint = correct ? '' : total < q.total ? 'sund.more' : 'sund.less';
        note.textContent = label('total') + ' ' + money(total) + (correct ? ' ✓' : ' · ' + KL.t(answer.hint));
      } };

    // The total is checked against the purse, never against a preset list.
    // Even the cheapest possible 100 kr. order needs at most 20 of one item.
    function draw() {
      var items = [], groups = [];
      ids.forEach(function (id) {
        if (!counts[id]) return;
        for (var i = 0; i < counts[id]; i++) items.push(id);
        groups.push('<span>' + counts[id] + ' × ' + A.item(id) + '</span>');
      });
      total = sum(q.place, items);
      order.innerHTML = items.length > 5 ? groups.join('') : items.map(A.item).join('');
      var terms = items.length > 5 ? ids.filter(function (id) { return counts[id]; }).map(function (id) {
        return counts[id] === 1 ? rates[id] : counts[id] + ' × ' + rates[id];
      }) : items.map(function (id) { return rates[id]; });
      note.textContent = terms.length ? terms.join(' + ') + ' = ?' : label('total') + ' ' + money(0);
    }
    prompt.querySelectorAll('.sund-rate').forEach(function (rate) {
      var plus = rate.querySelector('.sund-plus'), minus = rate.querySelector('.sund-minus');
      var qty = rate.querySelector('.sund-qty'), id = plus.dataset.item;
      counts[id] = 0;
      function change(delta) {
        counts[id] += delta;
        qty.textContent = counts[id];
        plus.disabled = counts[id] === 20;
        minus.disabled = counts[id] === 0;
        if (answer.hint) { answer.hint = ''; KL.koalaSay(label('exact_q')); }
        KL.sfx('dab', delta > 0 ? counts[id] - 1 : -1);
        draw();
      }
      plus.addEventListener('click', function () { change(1); });
      minus.addEventListener('click', function () { change(-1); });
    });
    draw();
    return [answer];
  }

  KL.register('sund', {
    levels: [{ id: 'tickets', labelKey: 'sund.tickets' }, { id: 'snacks', labelKey: 'sund.snacks' },
             { id: 'exact', labelKey: 'sund.exact' }],
    start: function (ctx) {
      KL.runGame({
        ctx: ctx, gameId: 'sund', levels: this.levels, makeQuestions: makeQuestions,
        promptText: function (q, lv) { return label(lv === 'exact' ? 'exact_q' : q.place + '_q'); },
        promptSpeech: function (q, lv) {
          return lv === 'exact' ? ['sund.exact_q', clip(q.total)] : ['sund.' + q.place + '_q'];
        },
        wrongSpeech: function (q, lv, a) { return a.hint ? [a.hint] : ['try_again', 'sund.' + q.place + '_q']; },
        build: function (q, prompt, choices, lv) {
          board(q, prompt, lv === 'exact');
          return lv === 'exact' ? basket(q, prompt, choices) : bill(q, prompt, choices);
        }
      });
      var row = ctx.main && ctx.main.querySelector('.level-row');
      if (row) {
        row.classList.add('sund-levels');
        row.insertAdjacentHTML('beforebegin', '<div class="sund-scene">' + A.scene() + '</div>');
        [A.item('adult') + A.item('child'), A.item('ice') + A.item('juice'), A.item('wallet')].forEach(function (art, i) {
          row.children[i].insertAdjacentHTML('afterbegin', '<span>' + art + '</span>');
        });
      }
    }
  });
})();
