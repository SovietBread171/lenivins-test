/* NovaSkill · интерактивный отчёт «свой отдел продаж»
   Данные — из тестового задания (июнь–август 2026). Все расчёты прозрачны и подписаны в интерфейсе. */

(function () {
  'use strict';

  /* ---------- Исходные данные ---------- */

  var MONTHS = {
    june: {
      label: 'Июнь', where: 'июне', warm: 92, hot: 9,
      insight: 'Июнь — точка отсчёта: 92 тёплых контакта и 9 горячих заявок в день. На одну горячую заявку приходится 10,2 тёплых контакта, а команда подрядчика уже сейчас в смене неполная — 9,2 из 12 человек.'
    },
    july: {
      label: 'Июль', where: 'июле', warm: 127, hot: 14,
      insight: 'Июль: +38 % тёплых контактов и +56 % горячих заявок к июню. Поток растёт, а штат подрядчика остаётся прежним — 12 человек, из них 9,2 в смене. Запас по людям заканчивается.'
    },
    august: {
      label: 'Август', where: 'августе', warm: 176, hot: 18,
      insight: 'Август: 176 тёплых контактов и 18 горячих заявок в день — рост на 91 % и 100 % к июню. Одна горячая заявка приходится примерно на 9,8 контакта, а в дни запуска поток вырастает до 420–690 контактов.'
    }
  };

  var FUNNELS = {
    warm: {
      cls: 'warm',
      unit: 'тёплых контактов',
      steps: [
        { name: 'Начали диалог', value: 64 },
        { name: 'Оформили заказ или внесли деньги', value: 18 },
        { name: 'Полностью оплатили за 14 дней', value: 7 }
      ],
      insight: 'Из 100 тёплых контактов до оплаты доходят 7. Почти половина отвала — на переходе «диалог → заказ»: 64 → 18. Это как раз тот участок, где лид остывает, пока ему не ответили.'
    },
    hot: {
      cls: 'hot',
      unit: 'горячих заявок',
      steps: [
        { name: 'Начали диалог', value: 82 },
        { name: 'Оформили заказ или внесли деньги', value: 61 },
        { name: 'Полностью оплатили за 14 дней', value: 43 }
      ],
      insight: 'Из 100 горячих заявок оплачивают 43 — в 6 раз больше, чем из тёплых контактов. Обрыв здесь меньше (21 п.п.), но очередь и медиана первого касания в 8 ч 40 мин бьют именно по горячим заявкам.'
    }
  };

  /* Допущения из задания: 48 ч полезной работы в день, 7 ч на менеджера за смену, отдел 7 дней в неделю.
     Пиковые дни (420 и 690 контактов) в калькуляторе не считаются: там линейная оценка даёт 17 и 27 человек
     в смену, и это вынесено в блок «Что делать» как сравнение — слайдер на такие значения не рассчитан. */
  var DEMAND_BASE = 48;                              // август, 176 контактов в день — допущение задания
  var HOURS_PER_SHIFT = 7;
  var RESERVE_K = 1.2;
  var DAYS = 7;
  var HOURS_PER_CONTACT = DEMAND_BASE / 176;          // ≈0,27 ч на контакт — одна ставка на весь отчёт
  var LAUNCH_CONTACTS = 420;                          // средний день живого запуска
  var PEAK_CONTACTS = 690;                            // максимальный пик

  var state = {
    month: 'august',      // выбранный месяц в блоке «Динамика потока»
    funnel: 'warm',
    loadContacts: 176,    // нагрузка на отдел, контактов в день (ползунок)
    managers: 7           // менеджеров в смене (ползунок)
  };

  /* ---------- Утилиты ---------- */

  function $(id) { return document.getElementById(id); }
  function num(v) { return String(Math.round(v * 10) / 10).replace('.', ','); }
  function pct(v) { return Math.round(v) + ' %'; }

  /* ---------- Блок 1: динамика потока ---------- */

  function buildFlowChart() {
    var W = 720, H = 300;
    var padL = 46, padR = 24, padT = 30, padB = 36;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var maxValue = 200; // общая шкала для обеих серий
    var keys = ['june', 'july', 'august'];
    var groupW = plotW / keys.length;
    var barWarm = 58, barHot = 28, barGap = 8;
    var groupBars = barWarm + barGap + barHot;
    var parts = [];

    // горизонтальные линии и подписи оси
    [0, 50, 100, 150, 200].forEach(function (v) {
      var y = padT + plotH - (v / maxValue) * plotH;
      parts.push('<line class="grid-line" x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '"/>');
      parts.push('<text class="axis-label" x="' + (padL - 10) + '" y="' + (y + 4) + '" text-anchor="end">' + v + '</text>');
    });

    keys.forEach(function (key, i) {
      var m = MONTHS[key];
      var cx = padL + groupW * i + groupW / 2;
      var active = key === state.month;

      if (active) {
        parts.push('<rect class="month-active-band" x="' + (cx - groupW / 2 + 8) + '" y="' + (padT - 14) +
          '" width="' + (groupW - 16) + '" height="' + (plotH + 14) + '" rx="14"/>');
      }

      // тёплые контакты
      var warmX = cx - groupBars / 2;
      var warmH = Math.max(3, (m.warm / maxValue) * plotH);
      var warmY = padT + plotH - warmH;
      parts.push('<rect class="bar" x="' + warmX + '" y="' + warmY + '" width="' + barWarm +
        '" height="' + warmH + '" rx="10" fill="' + (active ? 'url(#gradWarmActive)' : 'url(#gradWarm)') + '"/>');
      parts.push('<text class="bar-label" x="' + (warmX + barWarm / 2) + '" y="' + (warmY - 9) +
        '" text-anchor="middle">' + m.warm + '</text>');

      // горячие заявки
      var hotX = warmX + barWarm + barGap;
      var hotH = Math.max(4, (m.hot / maxValue) * plotH);
      var hotY = padT + plotH - hotH;
      parts.push('<rect class="bar" x="' + hotX + '" y="' + hotY + '" width="' + barHot +
        '" height="' + hotH + '" rx="7" fill="' + (active ? '#f472b6' : 'rgba(244,114,182,0.6)') + '"/>');
      parts.push('<text class="bar-label" x="' + (hotX + barHot / 2) + '" y="' + (hotY - 9) +
        '" text-anchor="middle" fill="#f9a8d4">' + m.hot + '</text>');

      parts.push('<text class="axis-label" x="' + cx + '" y="' + (H - 12) + '" text-anchor="middle">' + m.label + '</text>');
    });

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Динамика потока обращений по месяцам">' +
      '<defs>' +
      '<linearGradient id="gradWarm" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.6"/><stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.14"/>' +
      '</linearGradient>' +
      '<linearGradient id="gradWarmActive" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#7c5cff" stop-opacity="0.75"/>' +
      '</linearGradient>' +
      '</defs>' + parts.join('') + '</svg>';

    $('flowChart').innerHTML = svg;
  }

  function renderFlow() {
    var m = MONTHS[state.month];
    var june = MONTHS.june;
    var warmGrow = (m.warm - june.warm) / june.warm * 100;
    var hotGrow = (m.hot - june.hot) / june.hot * 100;

    $('warmVal').textContent = m.warm;
    $('hotVal').textContent = m.hot;
    $('ratioVal').textContent = num(m.warm / m.hot);

    if (state.month === 'june') {
      $('warmDelta').textContent = 'база отсчёта';
      $('hotDelta').textContent = 'база отсчёта';
    } else {
      $('warmDelta').textContent = '+' + Math.round(warmGrow) + ' % к июню';
      $('hotDelta').textContent = '+' + Math.round(hotGrow) + ' % к июню';
    }
    // подпись статичная (все три месяца) — иначе при переключении меняется перенос строк и слайд прыгает
    $('ratioNote').textContent = 'июнь ' + num(MONTHS.june.warm / MONTHS.june.hot) +
      ' · июль ' + num(MONTHS.july.warm / MONTHS.july.hot) +
      ' · август ' + num(MONTHS.august.warm / MONTHS.august.hot);
    $('flowInsight').textContent = m.insight;

    // слот под самый длинный из трёх текстов — иначе слайд прыгает при переключении месяца
    var longestInsight = '';
    Object.keys(MONTHS).forEach(function (key) {
      if (MONTHS[key].insight.length > longestInsight.length) longestInsight = MONTHS[key].insight;
    });
    $('flowSizer').textContent = longestInsight;

    buildFlowChart();
  }

  /* ---------- Блок 2: воронка ---------- */

  function buildFunnel() {
    var f = FUNNELS[state.funnel];
    var host = $('funnelChart');
    var html = '';
    f.steps.forEach(function (step, i) {
      html += '<div class="funnel-step">' +
        '<span class="funnel-step__name">' + step.name + '</span>' +
        '<div class="funnel-step__track"><div class="funnel-step__fill funnel-step__fill--' + f.cls +
        '" data-step="' + i + '" style="width:' + step.value + '%"></div></div>' +
        '<span class="funnel-step__value" data-value="' + i + '">' + step.value + '</span>' +
        '</div>';
    });
    host.innerHTML = html;
  }

  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* Числа меняются вместе с полосами: считаем от текущего значения к новому за 420 мс. */
  function animateNumber(el, to, format) {
    var from = typeof el._num === 'number' ? el._num : to;
    el._num = to;
    if (reduceMotion || from === to) { el.textContent = format(to); return; }

    var started = performance.now();
    var duration = 420;
    function frame(now) {
      var t = Math.min(1, (now - started) / duration);
      var eased = 1 - Math.pow(1 - t, 3);
      el.textContent = format(from + (to - from) * eased);
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function renderFunnel() {
    var f = FUNNELS[state.funnel];
    var host = $('funnelChart');

    if (!host.querySelector('.funnel-step')) buildFunnel();

    Array.prototype.forEach.call(host.querySelectorAll('.funnel-step__fill'), function (el, i) {
      el.className = 'funnel-step__fill funnel-step__fill--' + f.cls;
      el.style.width = f.steps[i].value + '%';
    });
    Array.prototype.forEach.call(host.querySelectorAll('.funnel-step__value'), function (el, i) {
      animateNumber(el, f.steps[i].value, function (v) { return String(Math.round(v)); });
    });

    var final = f.steps[f.steps.length - 1].value;
    var drop = f.steps[0].value - f.steps[1].value;

    animateNumber($('funnelFinal'), final, function (v) { return Math.round(v) + ' %'; });
    $('funnelFinalNote').textContent = 'из 100 ' + f.unit;
    animateNumber($('funnelDrop'), drop, function (v) { return '−' + Math.round(v) + ' п.п.'; });
    $('funnelDropNote').textContent = '«начали диалог → оформили заказ»';

    // текст вывода меняется — подгоняем слот, чтобы высота блока не прыгала
    $('funnelInsight').textContent = f.insight;
    var longest = FUNNELS.warm.insight.length >= FUNNELS.hot.insight.length
      ? FUNNELS.warm.insight : FUNNELS.hot.insight;
    $('funnelSizer').textContent = longest;
  }

  /* ---------- Блок 3: калькулятор штата ---------- */

  function setSliderFill(slider) {
    var min = Number(slider.min), max = Number(slider.max);
    var value = Number(slider.value);
    var pct = max > min ? (value - min) / (max - min) * 100 : 0;
    slider.style.setProperty('--pct', pct + '%');
  }

  function contactsLabel(contacts) {
    if (contacts === LAUNCH_CONTACTS) return 'как в средний день запуска';
    if (contacts === PEAK_CONTACTS) return 'как в пиковый день запуска';
    var found = null;
    Object.keys(MONTHS).forEach(function (key) {
      if (MONTHS[key].warm === contacts) found = MONTHS[key].where;
    });
    return found ? 'как в ' + found : '';
  }

  /* Диаграмма: столбец на каждый возможный состав смены, высота — загрузка смены в %,
     цвет — статус относительно потребности, линия — норма 100 %. */
  function renderCalcChart(demand, need, nMin, nMax) {
    var W = 660, H = 320;
    var padL = 44, padR = 14, padT = 40, padB = 38;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var maxLoad = 200;
    var count = nMax - nMin + 1;
    var slot = plotW / count;
    var barW = Math.max(5, Math.min(34, slot * 0.6));
    var parts = [];

    // горизонтальная сетка и подписи оси Y
    [0, 50, 100, 150, 200].forEach(function (v) {
      var y = padT + plotH - (v / maxLoad) * plotH;
      parts.push('<line class="grid-line' + (v === 100 ? ' grid-line--norm' : '') + '" x1="' + padL +
        '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '"/>');
      parts.push('<text class="axis-label" x="' + (padL - 8) + '" y="' + (y + 4) +
        '" text-anchor="end">' + v + ' %</text>');
    });
    var normY = padT + plotH - (100 / maxLoad) * plotH;
    parts.push('<text class="chart-norm-label" x="' + (W - padR) + '" y="' + (normY - 7) +
      '" text-anchor="end">норма 100 %</text>');

    // столбцы
    var labelEvery = count > 16 ? 3 : (count > 11 ? 2 : 1);
    for (var n = nMin; n <= nMax; n++) {
      var load = demand / (n * HOURS_PER_SHIFT) * 100;
      var shown = Math.min(load, maxLoad);
      var barH = Math.max(2, shown / maxLoad * plotH);
      var cx = padL + slot * (n - nMin) + slot / 2;
      var y = padT + plotH - barH;

      var kind = n < need ? 'deficit' : (n === need ? 'balance' : 'reserve');
      var current = n === state.managers;

      parts.push('<rect class="calc-bar calc-bar--' + kind + (current ? ' calc-bar--current' : '') +
        '" x="' + (cx - barW / 2) + '" y="' + y + '" width="' + barW + '" height="' + barH +
        '" rx="' + Math.min(7, barW / 2) + '"/>');

      // подписи: текущий состав и требуемый — всегда, остальные по шагу
      var showValue = current || n === need;
      if (showValue) {
        var nearLeft = cx < padL + plotW * 0.12;
        parts.push('<text class="chart-value" x="' + cx + '" y="' + (y - 8) + '" text-anchor="' +
          (nearLeft ? 'start' : 'middle') + '">' + Math.round(load) + ' %</text>');
      }

      var showX = (n === nMin) || (n === nMax) || (n === need) || current || ((n - nMin) % labelEvery === 0);
      if (showX && !showValue) {
        parts.push('<text class="axis-label" x="' + cx + '" y="' + (H - 12) + '" text-anchor="middle">' + n + '</text>');
      } else if (showX) {
        parts.push('<text class="axis-label axis-label--strong" x="' + cx + '" y="' + (H - 12) +
          '" text-anchor="middle">' + n + '</text>');
      }
    }

    // маркер «нужно» над столбцом потребности
    var needCx = padL + slot * (need - nMin) + slot / 2;
    parts.push('<text class="chart-need" x="' + needCx + '" y="' + (padT - 20) +
      '" text-anchor="middle">нужно ' + need + '</text>');
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Загрузка смены при разном числе менеджеров: ' +
      'нужно ' + need + ' человек, сейчас в смене ' + state.managers + ', загрузка ' +
      Math.round(demand / (state.managers * HOURS_PER_SHIFT) * 100) + ' процентов">' +
      parts.join('') + '</svg>';

    $('calcChart').innerHTML = svg;
  }

  function renderCalc() {
    var demand = state.loadContacts * HOURS_PER_CONTACT;
    var need = Math.ceil(demand / HOURS_PER_SHIFT);

    // диапазон ползунка «менеджеров в смене» растягивается и сжимается под нагрузку
    var nMin = Math.max(2, Math.ceil(need / 2));
    var nMax = need + 4;
    if (state.managers < nMin) state.managers = nMin;
    if (state.managers > nMax) state.managers = nMax;

    var managers = state.managers;
    var capacity = managers * HOURS_PER_SHIFT;
    var load = demand / capacity * 100;

    var weeklyShifts = need * DAYS;
    var base = Math.ceil(weeklyShifts / 5);
    var reserve = Math.ceil(base * RESERVE_K);
    var sixDay = Math.ceil(weeklyShifts / 6);

    // статус: сравниваем состав смены с потребностью
    var status, statusText, statusNote;
    if (managers < need) {
      status = 'deficit';
      statusText = 'Дефицит';
      statusNote = 'не хватает ' + (need - managers) + ' чел. в смене — загрузка ' + Math.round(load) + ' %';
    } else if (managers === need) {
      status = 'balance';
      statusText = 'Баланс';
      statusNote = 'ровно столько, сколько нужно: загрузка ' + Math.round(load) + ' %';
    } else {
      status = 'reserve';
      statusText = 'Резерв';
      statusNote = 'на ' + (managers - need) + ' чел. больше нужного — загрузка ' + Math.round(load) + ' %';
    }

    var statusEl = $('calcStatus');
    statusEl.setAttribute('data-status', status);
    $('statusText').textContent = statusText;
    $('statusNote').textContent = statusNote;

    // ползунки: значение всегда берём из состояния (лечит рассинхрон после перезагрузки страницы)
    var loadSlider = $('load');
    loadSlider.value = state.loadContacts;
    setSliderFill(loadSlider);

    var managerSlider = $('managers');
    managerSlider.min = nMin;
    managerSlider.max = nMax;
    managerSlider.value = managers;
    setSliderFill(managerSlider);

    $('managersMin').textContent = nMin;
    $('managersMax').textContent = nMax;
    $('managersVal').textContent = managers;
    $('managersHint').textContent = 'диапазон подстроен под нагрузку: ' + nMin + '–' + nMax;

    $('loadContacts').textContent = state.loadContacts;
    var label = contactsLabel(state.loadContacts);
    $('loadHint').textContent = '≈ ' + Math.round(demand) + ' ч полезной работы в день' + (label ? ' · ' + label : '');
    $('chartNote').textContent = 'нужно ' + Math.round(demand) + ' ч в день';

    $('capacityVal').textContent = num(capacity) + ' ч';
    $('loadVal').textContent = pct(load);
    $('loadNote').textContent = Math.round(demand) + ' ч работы';
    $('needVal').textContent = need;
    $('needNote').textContent = Math.round(demand) + ' ч ÷ ' + HOURS_PER_SHIFT + ' ч';
    $('baseVal').textContent = base;
    $('baseNote').textContent = weeklyShifts + ' смен ÷ 5';
    $('reserveVal').textContent = reserve;
    $('sixDayVal').textContent = sixDay;
    $('sixDayNote').textContent = weeklyShifts + ' смен ÷ 6';

    $('needVal').parentNode.classList.toggle('calc__cell--flag', load > 100);

    renderCalcChart(demand, need, nMin, nMax);
  }

  /* Нагрузка меняется — пересчитываем. Если месяц выбран кнопкой, состав смены
     встаёт на требуемое значение: калькулятор сразу показывает ответ, а не загадку. */
  function setLoad(contacts, snapManagers) {
    state.loadContacts = contacts;
    if (snapManagers) {
      state.managers = Math.ceil(contacts * HOURS_PER_CONTACT / HOURS_PER_SHIFT);
    }
    renderCalc();
  }

  /* ---------- Модальное окно ---------- */
  /* ---------- Модальное окно ---------- */

  var modal = $('recModal');
  var lastFocused = null;

  function openModal() {
    lastFocused = document.activeElement;
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    var closeBtn = modal.querySelector('.modal__close');
    if (closeBtn) closeBtn.focus();
  }

  function closeModal() {
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
  }

  /* ---------- События ---------- */

  function bind() {
    // месяцы
    Array.prototype.forEach.call(document.querySelectorAll('[data-month]'), function (btn) {
      btn.addEventListener('click', function () {
        state.month = btn.getAttribute('data-month');
        // переключателей месяца на странице два (поток и калькулятор) — подсвечиваем оба
        Array.prototype.forEach.call(document.querySelectorAll('[data-month]'), function (b) {
          b.setAttribute('aria-selected', String(b.getAttribute('data-month') === state.month));
        });
        renderFlow();
        setLoad(MONTHS[state.month].warm, true);
      });
    });

    // воронка
    Array.prototype.forEach.call(document.querySelectorAll('[data-funnel]'), function (btn) {
      btn.addEventListener('click', function () {
        state.funnel = btn.getAttribute('data-funnel');
        Array.prototype.forEach.call(document.querySelectorAll('[data-funnel]'), function (b) {
          b.setAttribute('aria-selected', String(b === btn));
        });
        renderFunnel();
      });
    });

    // ползунок нагрузки на отдел
    var loadSlider = $('load');
    loadSlider.addEventListener('input', function () {
      setLoad(Number(loadSlider.value), false);
    });

    // ползунок «менеджеров в смене»
    var managerSlider = $('managers');
    managerSlider.addEventListener('input', function () {
      state.managers = Number(managerSlider.value);
      renderCalc();
    });

    // модальное окно
    $('openRec').addEventListener('click', openModal);
    modal.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) {
        if (e.target.tagName === 'A') {
          modal.setAttribute('aria-hidden', 'true');
          document.body.style.overflow = '';
          return;
        }
        closeModal();
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal.getAttribute('aria-hidden') === 'false') closeModal();
    });
  }

  /* ---------- Колода: полноэкранные слайды с анимацией перехода ----------
     Страница превращается в слайдер: слайды лежат в фиксированном контейнере,
     переключение — анимация transform (не реальный скролл), поэтому «застрять»
     между слайдами нельзя. Перелистывание требует накопить заметный импульс
     прокрутки, после перехода — короткая блокировка от двойного пролистывания. */
  var WHEEL_THRESHOLD = 220;   // сколько нужно накопить прокрутки, чтобы перелистнуть
  var LOCK_MS = 820;           // пауза после перехода
  var deck = null;
  var slides = [];
  var current = 0;
  var wheelAcc = 0;
  var wheelTimer = null;
  var lockUntil = 0;

  function setSlideClass(index) {
    slides.forEach(function (slide, i) {
      slide.classList.toggle('is-active', i === index);
      if (i !== index) slide.scrollTop = 0;
    });
  }

  function updateDots(index) {
    Array.prototype.forEach.call(document.querySelectorAll('.dots__dot'), function (dot) {
      var active = dot.getAttribute('data-target') === slides[index].id;
      dot.classList.toggle('is-active', active);
      dot.setAttribute('aria-current', active ? 'true' : 'false');
    });
  }

  function goTo(index, instant) {
    if (!deck || !slides.length) return;
    index = Math.max(0, Math.min(slides.length - 1, index));
    current = index;

    if (instant || reduceMotion) {
      deck.style.transition = 'none';
      deck.style.transform = 'translate3d(0,' + (-index * 100) + '%,0)';
      void deck.offsetHeight;                 // сброс перехода, чтобы не анимировать старт
      deck.style.transition = '';
    } else {
      deck.style.transform = 'translate3d(0,' + (-index * 100) + '%,0)';
    }

    setSlideClass(index);
    updateDots(index);
    lockUntil = performance.now() + LOCK_MS;
  }

  function stepSlide(direction) {
    if (performance.now() < lockUntil) return;
    var next = current + direction;
    if (next < 0 || next >= slides.length) return;
    goTo(next);
  }

  function onWheel(event) {
    if (event.ctrlKey) return;                       // масштабирование страницы
    var slide = slides[current];
    var inner = slide.scrollHeight - slide.clientHeight;
    var down = event.deltaY > 0;

    if (inner > 2) {                                  // внутри длинного слайда — сначала читаем его
      var atEdge = down
        ? slide.scrollTop + slide.clientHeight >= slide.scrollHeight - 1
        : slide.scrollTop <= 0;
      if (!atEdge) return;
    }

    event.preventDefault();
    if (performance.now() < lockUntil) return;

    wheelAcc += event.deltaY;
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(function () { wheelAcc = 0; }, 600);

    if (Math.abs(wheelAcc) >= WHEEL_THRESHOLD) {
      var direction = wheelAcc > 0 ? 1 : -1;
      wheelAcc = 0;
      stepSlide(direction);
    }
  }

  function onKeyDown(event) {
    var target = event.target;
    var tag = ((target && target.tagName) || '').toLowerCase();
    if (/input|textarea|select/.test(tag) || (target && target.isContentEditable)) return;
    // у кнопок и ссылок пробел должен срабатывать как нажатие, остальное листаем
    var activatable = /button|a/.test(tag);
    switch (event.key) {
      case 'ArrowDown': case 'PageDown':
        event.preventDefault(); stepSlide(1); break;
      case 'ArrowUp': case 'PageUp':
        event.preventDefault(); stepSlide(-1); break;
      case ' ':
        if (activatable && !event.shiftKey) return;
        event.preventDefault(); stepSlide(event.shiftKey ? -1 : 1);
        break;
      case 'Home': event.preventDefault(); goTo(0); break;
      case 'End': event.preventDefault(); goTo(slides.length - 1); break;
      default: break;
    }
  }

  var touchStartY = null;

  function onTouchStart(event) {
    touchStartY = event.touches && event.touches.length === 1 ? event.touches[0].clientY : null;
  }

  function onTouchEnd(event) {
    if (touchStartY === null) return;
    var slide = slides[current];
    var inner = slide.scrollHeight - slide.clientHeight;
    var endY = event.changedTouches && event.changedTouches[0] ? event.changedTouches[0].clientY : touchStartY;
    var delta = touchStartY - endY;          // > 0 — свайп вверх, вперёд
    touchStartY = null;
    if (Math.abs(delta) < 70) return;

    if (inner > 2) {
      // на длинном слайде сначала дочитываем его, и только у края перелистываем
      var atEdge = delta > 0
        ? slide.scrollTop + slide.clientHeight >= slide.scrollHeight - 4
        : slide.scrollTop <= 4;
      if (!atEdge) return;
    }
    stepSlide(delta > 0 ? 1 : -1);
  }

  function initDeck() {
    deck = $('deck');
    slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
    if (!deck || !slides.length) return;

    document.body.classList.add('deck-ready');
    goTo(0, true);

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });

    // точки и любые внутренние ссылки ведут к нужному слайду
    document.addEventListener('click', function (event) {
      var link = event.target.closest ? event.target.closest('a[href^="#"]') : null;
      if (!link) return;
      var id = link.getAttribute('href').slice(1);
      var index = -1;
      slides.forEach(function (slide, i) { if (slide.id === id) index = i; });
      if (index < 0) return;
      event.preventDefault();
      goTo(index);
    });
  }

  /* ---------- Подгонка слайда под высоту экрана ----------
     Если контент раздела чуть выше окна (низкие ноутбучные экраны), аккуратно
     масштабируем его, чтобы слайд целиком помещался на экране. На мобильных, где
     контент в разы выше окна, масштаб не применяется — там обычная прокрутка. */
  function fitSlide(slide) {
    var container = slide.querySelector('.container');
    if (!container) return;
    container.style.zoom = '';

    var cs = window.getComputedStyle(slide);
    var padTop = parseFloat(cs.paddingTop);
    var padBottom = parseFloat(cs.paddingBottom);
    var available = slide.clientHeight - padTop - padBottom;
    if (available < 240) return;

    var minZoom = window.innerWidth < 900 ? 0.8 : 0.7;
    var zoom = 1;

    // повторяем, пока слайд не перестанет переполняться (zoom даёт субпиксельный остаток)
    for (var i = 0; i < 6; i++) {
      if (slide.scrollHeight <= slide.clientHeight) break;
      var content = slide.scrollHeight - padTop - padBottom;
      var k = Math.max(0.5, (available - 3) / content);
      if (zoom * k < minZoom) {        // дошли до предела — фиксируем минимальный масштаб
        zoom = minZoom;
        container.style.zoom = String(minZoom);
        break;
      }
      zoom = Math.min(1, Math.max(minZoom, zoom * k * 0.998));
      container.style.zoom = String(Math.round(zoom * 1000) / 1000);
    }
  }

  function fitSlides() {
    Array.prototype.slice.call(document.querySelectorAll('.slide')).forEach(fitSlide);
  }

  /* ---------- Старт ---------- */

  function init() {
    bind();
    renderFlow();
    renderFunnel();
    renderCalc();
    initDeck();
    fitSlides();

    // содержимое может дозреть после первой отрисовки (шрифты, SVG, подписи) — подгоняем ещё раз
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { fitSlides(); });
    }
    requestAnimationFrame(function () { fitSlides(); });
    setTimeout(fitSlides, 350);

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        fitSlides();
        goTo(current, true);
      }, 150);
    }, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
