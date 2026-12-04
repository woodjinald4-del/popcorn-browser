/* Seed Chip — demo PopCorn extension (v0.3.0).
 *
 * Runs on every page (matches every http(s) URL). Shows a small Seed chip in the
 * bottom-left corner and counts visits per origin with
 * popcorn.storage.local, so it exercises the full PopCorn extension path:
 * popcorn.json manifest -> content script injection -> window.popcorn API
 * -> main-process storage -> answer back to this page.
 *
 * Install: Settings -> Extensions -> "Load unpacked PopCorn extension",
 * pick this folder (demo-extensions/seed-chip). Or copy it into
 * <userData>/popcorn-extensions/seed-chip/ and restart.
 */
(function () {
  'use strict';

  if (!window.popcorn) return; // no PopCorn API on this page (e.g. blocked injection)

  var origin = '';
  try {
    origin = window.location.origin || '';
  } catch (e) {
    origin = '';
  }

  function showChip(visits) {
    try {
      if (document.getElementById('popcorn-seed-chip')) return;
      var chip = document.createElement('div');
      chip.id = 'popcorn-seed-chip';
      chip.textContent = '\u{1F331} PopCorn Seed \u00B7 ' + visits + (visits === 1 ? ' visit' : ' visits');
      chip.title = 'Seed Chip demo extension — visits to ' + origin + ' counted with popcorn.storage.local';
      chip.style.cssText =
        'position:fixed;left:12px;bottom:12px;z-index:2147483647;' +
        'background:#F59E0B;color:#fff;font:600 12px/1 system-ui,sans-serif;' +
        'padding:7px 12px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25);' +
        'cursor:default;user-select:none;';
      document.body.appendChild(chip);
    } catch (e) {
      /* a page that forbids DOM writes simply gets no chip */
    }
  }

  var key = 'visits:' + origin;
  window.popcorn.storage.local
    .get(key)
    .then(function (res) {
      var count = (res && typeof res[key] === 'number' ? res[key] : 0) + 1;
      var items = {};
      items[key] = count;
      return window.popcorn.storage.local.set(items).then(function () {
        return count;
      });
    })
    .then(function (count) {
      if (document.body) showChip(count);
      else document.addEventListener('DOMContentLoaded', function () { showChip(count); });
    })
    .catch(function () {
      /* storage unavailable — still show the chip without a count */
      if (document.body) showChip(0);
    });
})();
