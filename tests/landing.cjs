const puppeteer = require('puppeteer-core');
const path = require('path');

const URL = process.env.TEST_URL || ('file://' + path.resolve(__dirname, '../landing/index.html'));
const OUT = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'nova-'));
require('fs').mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, actual, expected) {
  const ok = String(actual) === String(expected);
  results.push({ ok, name, actual, expected });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${actual}${ok ? '' : ' (ожидалось ' + expected + ')'}`);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--disable-gpu', '--hide-scrollbars']
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.goto(URL, { waitUntil: 'load' });

  const text = sel => page.$eval(sel, el => el.textContent.trim());
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // перейти к слайду по точке навигации (страница не скроллится — переключается колода)
  const goToSlide = async id => {
    await page.click(`.dots__dot[data-target="${id}"]`);
    await wait(950);
  };
  // клик по элементу: сначала переходим к слайду, в котором он лежит
  const click = async sel => {
    const id = await page.$eval(sel, el => { const s = el.closest('.slide'); return s ? s.id : null; });
    if (id) await goToSlide(id);
    await page.click(sel);
  };
  const activeSlide = () => page.evaluate(() => (document.querySelector('.slide.is-active') || {}).id);

  // --- 1. Старт
  check('старт: тёплые контакты (август)', await text('#warmVal'), '176');
  check('старт: горячие заявки (август)', await text('#hotVal'), '18');
  check('старт: соотношение', await text('#ratioVal'), '9,8');
  check('старт: дельта тёплых', await text('#warmDelta'), '+91 % к июню');
  check('старт: статус калькулятора', await text('#statusText'), 'Баланс');
  check('старт: загрузка', await text('#loadVal'), '98 %');
  check('старт: штат с резервом', await text('#reserveVal'), '12');
  check('старт: базовый штат 5/2', await text('#baseVal'), '10');

  // --- 2. Переключатель периода (блок «Динамика потока») — он же задаёт нагрузку калькулятора
  await click('[data-month="june"]');
  check('июнь: тёплые контакты', await text('#warmVal'), '92');
  check('июнь: горячие заявки', await text('#hotVal'), '9');
  check('июнь: дельта', await text('#warmDelta'), 'база отсчёта');
  check('июнь: соотношение', await text('#ratioVal'), '10,2');
  check('июнь: нагрузка в калькуляторе стала 92', await text('#loadContacts'), '92');
  check('июнь: нужно 4 менеджера в смене', await text('#needVal'), '4');
  check('июнь: подпись нагрузки', (await text('#loadHint')).includes('как в июне'), true);

  await click('[data-month="july"]');
  check('июль: тёплые контакты', await text('#warmVal'), '127');
  check('июль: горячие заявки', await text('#hotVal'), '14');
  check('июль: дельта тёплых', await text('#warmDelta'), '+38 % к июню');
  check('июль: дельта горячих', await text('#hotDelta'), '+56 % к июню');
  check('июль: нагрузка в калькуляторе 127', await text('#loadContacts'), '127');
  check('июль: нужно 5 менеджеров в смене', await text('#needVal'), '5');

  await click('[data-month="august"]');
  check('август: возврат', await text('#warmVal'), '176');
  check('август: нагрузка в калькуляторе 176', await text('#loadContacts'), '176');
  check('август: нужно 7 в смене', await text('#needVal'), '7');
  check('август: состав смены встал на 7', await text('#managersVal'), '7');

  // --- 3. Переключатель воронки
  check('воронка тёплые: финал', await text('#funnelFinal'), '7 %');
  check('воронка тёплые: обрыв', await text('#funnelDrop'), '−46 п.п.');
  await click('[data-funnel="hot"]');
  await wait(700);   // числа анимируются, ждём завершения
  check('воронка горячие: финал', await text('#funnelFinal'), '43 %');
  check('воронка горячие: обрыв', await text('#funnelDrop'), '−21 п.п.');
  const widths = await page.$$eval('#funnelChart .funnel-step__fill', els => els.map(e => e.style.width));
  check('воронка горячие: полосы', widths.join(','), '82%,61%,43%');
  await click('[data-funnel="warm"]');
  await wait(700);
  const widths2 = await page.$$eval('#funnelChart .funnel-step__fill', els => els.map(e => e.style.width));
  check('воронка тёплые: полосы', widths2.join(','), '64%,18%,7%');

  // --- 3b. Числа воронки анимируются вместе с полосами
  const seen = { final: [], drop: [], steps: [] };
  await click('[data-funnel="hot"]');
  for (let i = 0; i < 26; i++) {
    seen.final.push(await text('#funnelFinal'));
    seen.drop.push(await text('#funnelDrop'));
    seen.steps.push(await page.$eval('#funnelChart .funnel-step__value', el => el.textContent.trim()));
    await wait(25);
  }
  check('«до оплаты доходит»: число считается, а не прыгает',
    seen.final.some(v => v !== '7 %' && v !== '43 %'), true);
  check('«главный обрыв»: число тоже считается',
    seen.drop.some(v => v !== '−46 п.п.' && v !== '−21 п.п.'), true);
  check('значения ступеней воронки считаются',
    seen.steps.some(v => v !== '64' && v !== '82'), true);
  await wait(400);
  check('после анимации: горячая воронка 82 / 61 / 43',
    (await page.$$eval('#funnelChart .funnel-step__value', els => els.map(e => e.textContent.trim()).join(','))),
    '82,61,43');
  check('после анимации: финал 43 %', await text('#funnelFinal'), '43 %');
  check('после анимации: обрыв −21 п.п.', await text('#funnelDrop'), '−21 п.п.');

  // --- 3c. Высота блока воронки не должна прыгать при переключении
  const hHot = await page.$eval('#funnel', el => Math.round(el.getBoundingClientRect().height));
  await click('[data-funnel="warm"]');
  await wait(700);
  const hWarm = await page.$eval('#funnel', el => Math.round(el.getBoundingClientRect().height));
  check('высота блока воронки одинаковая в обоих состояниях', hHot === hWarm, true);
  if (hHot !== hWarm) console.log('   высоты:', hHot, 'vs', hWarm);
  await wait(300);
  check('вернулись к тёплой воронке: финал 7 %', await text('#funnelFinal'), '7 %');
  check('вернулись к тёплой воронке: обрыв −46 п.п.', await text('#funnelDrop'), '−46 п.п.');

  // --- 3d. Колода: переключение анимацией, а не скроллом
  check('страница работает как колода (deck-ready)', await page.evaluate(() => document.body.classList.contains('deck-ready')), true);
  check('у страницы отключена обычная прокрутка',
    await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden');
  check('точек в навигации — семь (по числу слайдов)', (await page.$$('.dots__dot')).length, 7);

  await goToSlide('hero');
  check('на первом слайде активна первая точка', await activeSlide(), 'hero');
  check('счётчика «01 / 07» нет', await page.$('#dotsCounter'), null);

  // один щелчок колеса не перелистывает — нужно накопить импульс
  await page.mouse.wheel({ deltaY: 100 });
  await wait(400);
  check('один щелчок колеса не перелистывает слайд', await activeSlide(), 'hero');

  // три щелчка подряд — перелистывает ровно на один слайд
  for (let i = 0; i < 3; i++) { await page.mouse.wheel({ deltaY: 100 }); await wait(80); }
  await wait(1100);
  check('три щелчка колеса перелистывают на один слайд', await activeSlide(), 'flow');

  // двойной сильный импульс не промахивается через слайд
  await page.mouse.wheel({ deltaY: 400 });
  await wait(100);
  await page.mouse.wheel({ deltaY: 400 });
  await wait(1200);
  check('двойной импульс не перескакивает через слайд', await activeSlide(), 'funnel');

  // переход — анимация transform на высоту экрана, сама страница не скроллится
  const deckState = await page.evaluate(() => {
    const deck = document.getElementById('deck');
    const m = new DOMMatrixReadOnly(getComputedStyle(deck).transform);
    return {
      shift: Math.round(m.m42),
      vh: window.innerHeight,
      index: [...document.querySelectorAll('.slide')].findIndex(s => s.classList.contains('is-active')),
      scrollY: Math.round(window.scrollY),
      transition: getComputedStyle(deck).transitionProperty,
      snap: getComputedStyle(document.documentElement).scrollSnapType,
      duration: getComputedStyle(deck).transitionDuration
    };
  });
  check('сдвиг колоды кратен высоте экрана', deckState.shift, -deckState.index * deckState.vh);
  check('сама страница при этом не прокручена', deckState.scrollY, 0);
  check('переход выполняется анимацией transform', deckState.transition.includes('transform'), true);
  check('длительность перехода — 0.85s', deckState.duration, '0.85s');
  check('scroll-snap больше не используется', deckState.snap, 'none');

  // клавиатура
  await page.keyboard.press('ArrowDown');
  await wait(1100);
  check('стрелка вниз перелистывает вперёд', await activeSlide(), 'speed');
  await page.keyboard.press('ArrowUp');
  await wait(1100);
  check('стрелка вверх перелистывает назад', await activeSlide(), 'funnel');

  // клик по точке
  await goToSlide('calc');
  check('клик по точке ведёт к нужному слайду', await activeSlide(), 'calc');
  check('активная точка соответствует слайду',
    await page.$eval('.dots__dot.is-active', el => el.getAttribute('data-target')), 'calc');
  check('слайд «Расчёт штата» стоит вплотную к верху экрана',
    await page.$eval('#calc', el => Math.abs(el.getBoundingClientRect().top) < 2), true);

  await goToSlide('hero');
  check('возврат на первый слайд', await activeSlide(), 'hero');

  // --- 3d2. Композиция: контент по центру экрана и на одной верхней линии
  const layout = await page.evaluate(() => [...document.querySelectorAll('.slide')].map(el => {
    const container = el.querySelector('.container');
    const c = container.getBoundingClientRect();
    const s = el.getBoundingClientRect();
    return {
      id: el.id,
      left: Math.round(c.left),
      right: Math.round(window.innerWidth - c.right),
      // offsetTop — позиция в вёрстке (без translate у неактивных слайдов)
      top: Math.round(container.offsetTop)
    };
  }));
  check('контент по центру экрана (левое и правое поле равны)',
    layout.every(l => Math.abs(l.left - l.right) <= 2) ? 'да' : JSON.stringify(layout.map(l => [l.id, l.left, l.right])), 'да');
  const tops = layout.map(l => l.top);
  check('у всех слайдов одна и та же верхняя линия',
    Math.max(...tops) - Math.min(...tops) <= 2 ? 'да' : JSON.stringify(tops), 'да');
  check('контент не прижат к левому краю', layout.every(l => l.left > 40) ? 'да' : 'прижат', 'да');

  // --- 3e. Каждый слайд — ровно экран, без линий-разделителей
  const viewportH = await page.evaluate(() => window.innerHeight);
  const slideInfo = await page.evaluate(() => [...document.querySelectorAll('.slide')].map(el => {
    const cs = getComputedStyle(el);
    const marker = getComputedStyle(el, '::before');
    return {
      id: el.id,
      height: Math.round(el.getBoundingClientRect().height),
      contentFits: el.scrollHeight <= el.clientHeight + 2,
      divider: marker.content,
      dividerH: marker.height
    };
  }));
  check('слайдов семь', slideInfo.length, 7);
  check('каждый слайд по высоте равен экрану',
    slideInfo.every(sl => Math.abs(sl.height - viewportH) <= 2) ? 'да' : JSON.stringify(slideInfo.map(s => [s.id, s.height])), 'да');
  check('содержимое каждого слайда влезает без внутренней прокрутки',
    slideInfo.every(sl => sl.contentFits) ? 'да' : slideInfo.filter(sl => !sl.contentFits).map(sl => sl.id).join(','), 'да');
  check('линий-разделителей между слайдами нет',
    slideInfo.every(sl => sl.divider === 'none') ? 'да' : 'есть', 'да');

  // измеряет вёрстку слайда без учёта масштаба: высоту контента и позицию первого блока
  const measureState = id => page.evaluate(i => {
    const s = document.getElementById(i);
    const c = s.querySelector('.container');
    const zoom = parseFloat(c.style.zoom || '1');
    const body = s.querySelector('.slide__body');
    const first = body.firstElementChild;
    const sr = s.getBoundingClientRect();
    const sum = [...body.children].reduce((acc, el) => acc + el.getBoundingClientRect().height, 0);
    return {
      content: Math.round(sum / zoom),          // настоящая высота содержимого, а не растянутого контейнера
      firstTop: Math.round((first.getBoundingClientRect().top - sr.top) / zoom)
    };
  }, id);

  // переключает любые состояния слайда и проверяет, что вёрстка не сдвигается
  const stabilityRuns = () => [
    { slide: 'flow', values: ['june', 'july', 'august'],
      set: async v => { await page.click(`.slide.is-active [data-month="${v}"]`); await wait(380); } },
    { slide: 'funnel', values: ['warm', 'hot'],
      set: async v => { await page.click(`.slide.is-active [data-funnel="${v}"]`); await wait(800); } },
    { slide: 'calc', values: [92, 176, 420, 690],
      set: async v => { await page.$eval('#load', (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v); await wait(450); } },
    { slide: 'calc', values: [4, 6, 7, 10, 14], label: 'состав смены',
      set: async v => { await page.$eval('#managers', (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v); await wait(320); } }
  ];

  const checkStability = async prefix => {
    for (const run of stabilityRuns()) {
      await goToSlide(run.slide);
      const rows = [];
      for (const v of run.values) { await run.set(v); rows.push(await measureState(run.slide)); }
      const cs = rows.map(r => r.content), ts = rows.map(r => r.firstTop);
      const dev = Math.max(Math.max(...cs) - Math.min(...cs), Math.max(...ts) - Math.min(...ts));
      const name = run.label ? `${run.slide} (${run.label})` : run.slide;
      check(`${prefix}слайд «${name}»: переключение состояний не двигает вёрстку`,
        dev <= 1 ? 'да' : `${dev} px — контент ${cs.join('/')}, верх ${ts.join('/')}`, 'да');
    }
  };

  await checkStability('');
  // прогон стабильности оставляет слайды в последнем состоянии — возвращаем базовое
  await goToSlide('flow');
  await page.click('.slide.is-active [data-month="august"]');
  await wait(400);

  // --- 4. Калькулятор
  const sliders = await page.evaluate(() => {
    const l = document.getElementById('load'), m = document.getElementById('managers');
    return { loadMin: l.min, loadMax: l.max, loadVal: l.value, mMin: m.min, mMax: m.max, mVal: m.value };
  });
  check('ползунок нагрузки: 70–700, по умолчанию 176',
    `${sliders.loadMin}-${sliders.loadMax}/${sliders.loadVal}`, '70-700/176');
  check('ползунок состава: диапазон подстроен под нагрузку 176 (4–11), значение 7',
    `${sliders.mMin}-${sliders.mMax}/${sliders.mVal}`, '4-11/7');
  check('нужно менеджеров в смене: 48 ч ÷ 7 ч', await text('#needVal'), '7');
  check('нужно менеджеров: подпись формулы', await text('#needNote'), '48 ч ÷ 7 ч');
  check('подсказка нагрузки указывает месяц', (await text('#loadHint')).includes('как в августе'), true);
  check('диаграмма построена', (await page.$$('#calcChart svg .calc-bar')).length, 8);
  check('в диаграмме 3 красных столбца (4, 5, 6 человек)', (await page.$$('#calcChart .calc-bar--deficit')).length, 3);
  check('в диаграмме 1 жёлтый столбец (ровно нужно)', (await page.$$('#calcChart .calc-bar--balance')).length, 1);
  check('в диаграмме 4 зелёных столбца (с запасом)', (await page.$$('#calcChart .calc-bar--reserve')).length, 4);

  async function setRange(id, v) {
    await page.$eval(id, (el, val) => {
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
  }

  // состав меньше нужного → дефицит
  await setRange('#managers', 6);
  check('6 в смене: статус', await text('#statusText'), 'Дефицит');
  check('6 в смене: загрузка', await text('#loadVal'), '114 %');
  check('6 в смене: штат считается от потребности, а не от ползунка', await text('#baseVal'), '10');

  // состав больше нужного → резерв
  await setRange('#managers', 10);
  check('10 в смене: статус', await text('#statusText'), 'Резерв');
  check('10 в смене: загрузка', await text('#loadVal'), '69 %');
  await setRange('#managers', 7);
  check('7 в смене: возврат к балансу', await text('#statusText'), 'Баланс');

  // нагрузка растягивает диапазон ползунка состава
  await setRange('#load', 420);
  check('нагрузка 420: нужно 17 в смене', await text('#needVal'), '17');
  check('нагрузка 420: диапазон состава 9–21', await text('#managersHint'), 'диапазон подстроен под нагрузку: 9–21');
  check('нагрузка 420: штат 24 / 29', (await text('#baseVal')) + '/' + (await text('#reserveVal')), '24/29');
  check('нагрузка 420: подсказка про день запуска', (await text('#loadHint')).includes('средний день запуска'), true);
  await setRange('#managers', 17);
  check('17 в смене при нагрузке 420: статус', await text('#statusText'), 'Баланс');
  check('17 в смене: загрузка 96 %', await text('#loadVal'), '96 %');

  // пик
  await setRange('#load', 690);
  check('нагрузка 690: нужно 27 в смене', await text('#needVal'), '27');
  check('нагрузка 690: штат 38 / 46', (await text('#baseVal')) + '/' + (await text('#reserveVal')), '38/46');

  // возврат к базовому сценарию
  await setRange('#load', 176);
  await setRange('#managers', 7);
  check('возврат: нужно 7', await text('#needVal'), '7');
  check('возврат: статус', await text('#statusText'), 'Баланс');

  // --- 5. Месяц задаёт нагрузку
  await click('[data-month="june"]');
  check('июнь: нагрузка стала 92', await text('#loadContacts'), '92');
  check('июнь: состав смены встал на потребность (4)', await text('#managersVal'), '4');
  check('июнь: нужно 4 в смене', await text('#needVal'), '4');
  check('июнь: штат 6 / 8', (await text('#baseVal')) + '/' + (await text('#reserveVal')), '6/8');
  check('июнь: статус', await text('#statusText'), 'Баланс');
  check('июнь: подсказка', (await text('#loadHint')).includes('как в июне'), true);

  await click('[data-month="july"]');
  check('июль: нагрузка 127', await text('#loadContacts'), '127');
  check('июль: нужно 5 в смене', await text('#needVal'), '5');
  check('июль: штат 7 / 9', (await text('#baseVal')) + '/' + (await text('#reserveVal')), '7/9');

  await click('[data-month="august"]');
  check('август: нагрузка 176', await text('#loadContacts'), '176');
  check('август: нужно 7 в смене', await text('#needVal'), '7');
  check('август: штат 10 / 12', (await text('#baseVal')) + '/' + (await text('#reserveVal')), '10/12');
  check('нагрузка 176: диаграмма снова из 8 столбцов', (await page.$$('#calcChart svg .calc-bar')).length, 8);

  // --- 5b. Рассинхрон ползунка после перезагрузки страницы (найденный баг)
  await page.evaluate(() => { document.getElementById('managers').value = 11; });
  await page.reload({ waitUntil: 'networkidle2' });
  const sync = await page.evaluate(() => {
    const m = document.getElementById('managers');
    const l = document.getElementById('load');
    return {
      mValue: m.value, mLabel: document.getElementById('managersVal').textContent,
      mPct: getComputedStyle(m).getPropertyValue('--pct').trim(),
      lValue: l.value, lLabel: document.getElementById('loadContacts').textContent,
      expectPct: Math.round((Number(m.value) - Number(m.min)) / (Number(m.max) - Number(m.min)) * 100) + '%'
    };
  });
  check('после перезагрузки значение ползунка совпадает с подписью',
    sync.mValue === sync.mLabel && sync.lValue === sync.lLabel, true);
  check('заливка ползунка совпадает с его значением',
    Math.round(parseFloat(sync.mPct)) + '%', sync.expectPct);

  // --- 6. Модальное окно
  check('модалка закрыта до клика', await page.$eval('#recModal', el => el.getAttribute('aria-hidden')), 'true');
  await click('#openRec');
  check('модалка открылась', await page.$eval('#recModal', el => el.getAttribute('aria-hidden')), 'false');
  check('модалка видима', await page.$eval('#recModal .modal__panel', el => el.getBoundingClientRect().height > 100), 'true');
  await page.keyboard.press('Escape');
  check('модалка закрылась по Esc', await page.$eval('#recModal', el => el.getAttribute('aria-hidden')), 'true');

  // --- 7. Скриншоты (десктоп)
  await click('[data-month="august"]');
  const sections = ['flow', 'funnel', 'speed', 'calc', 'decision', 'peaks'];
  for (const id of sections) {
    await goToSlide(id);
    await page.screenshot({ path: `${OUT}/desktop_${id}.png` });
  }
  await goToSlide('hero');
  await click('#openRec');
  await new Promise(r => setTimeout(r, 400));
  await page.screenshot({ path: `${OUT}/desktop_modal.png` });
  await page.keyboard.press('Escape');

  // --- 7a2. Блок «Что делать»: таблица сравнения по пикам согласована с калькулятором
  const peak = await page.$$eval('.peak__row', els => els.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
  check('в блоке «Что делать» три строки сравнения по пикам', peak.length, 3);
  check('день запуска: 17 в смене / 24 в штате / 29 с резервом',
    peak[1].includes('17 в смене') && peak[1].includes('24 в штате') && peak[1].includes('29 с резервом'), true);
  check('пиковый день: 27 в смене / 38 в штате / 46 с резервом',
    peak[2].includes('27 в смене') && peak[2].includes('38 в штате') && peak[2].includes('46 с резервом'), true);
  check('оговорка о линейной оценке есть',
    await page.$eval('.peak__lead', el => el.textContent.includes('линейно по потоку')), true);

  // --- 7b. Согласованность чисел в текстах с расчётами
  const stepMetrics = await page.$$eval('.step__metric', els => els.map(e => e.textContent.trim()));
  check('метрика пикового штата согласована с калькулятором',
    stepMetrics[1].includes('17') && stepMetrics[1].includes('27'),
    true);
  const pageText = await page.evaluate(() => document.body.innerText);
  check('в тексте нет чисел «14–17» (старая ошибка)', !pageText.includes('14–17'), true);
  check('в тексте есть ключевые цифры задания',
    ['8 ч 40 мин', '6 %', '64 %', '65 %', '9,2', '96', '118', '128 мин', '6,2 ч', '48 ч', '43 %', '7 %', '420', '690', '86']
      .every(t => pageText.includes(t)), true);

  // --- 7c. вычитка: типичные опечатки и грамматика
  const bodyText = await page.evaluate(() => document.body.innerText);
  check('нет «менеджеров в смену» (правильно: в смене)', !/менеджеров в смену/.test(bodyText), true);
  const doubleSpaceLines = bodyText.split('\n').filter(l => /\S {2,}\S/.test(l));
  check('нет двойных пробелов внутри строк текста', doubleSpaceLines.length === 0, true);
  if (doubleSpaceLines.length) console.log('   двойные пробелы:', JSON.stringify(doubleSpaceLines.slice(0, 3)));
  check('нет «ё»-разнобоя в ключевых словах', !/Все цифры вымешлены|Пришлите любой адресс/.test(bodyText), true);

  // --- 7d. Слайды целиком влезают на разных экранах
  for (const [w, h] of [[1920, 1080], [1920, 890], [1440, 900], [1366, 768], [1280, 720]]) {
    await page.setViewport({ width: w, height: h });
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await wait(600);
    const bad = await page.evaluate(() => [...document.querySelectorAll('.slide')]
      .filter(el => Math.round(el.getBoundingClientRect().height) > window.innerHeight + 2
                 || el.scrollHeight > el.clientHeight + 2)
      .map(el => el.id));
    check(`${w}×${h}: все 7 слайдов влезают в экран`, bad.length === 0 ? 'да' : bad.join(','), 'да');
  }
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await wait(500);

  // --- 7e. Мобильные экраны: слайд влезает целиком, точки не налезают, текст читаем
  for (const [w, h] of [[360, 640], [360, 780], [390, 844], [412, 915]]) {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await wait(900);
    const res = await page.evaluate(() => {
      const dots = document.querySelector('.dots').getBoundingClientRect();
      const slides = [...document.querySelectorAll('.slide')];
      const over = slides.filter(el => el.scrollHeight > el.clientHeight + 2).map(el => el.id);
      // фактический правый край текста (по Range, а не по рамке блока)
      const textRightOf = el => {
        let max = 0;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          if (!node.nodeValue.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const rect = range.getBoundingClientRect();
          if (rect.width > 0 && rect.right > max) max = rect.right;
        }
        return max;
      };
      // насколько текст заходит под рельсу точек (в пикселях, максимум по всем слайдам)
      let maxOverlap = 0;
      for (const el of slides) {
        const r = textRightOf(el);
        if (r - dots.left > maxOverlap) maxOverlap = r - dots.left;
      }
      const cont = document.querySelector('.slide.is-active .container');
      const contStyle = getComputedStyle(cont);
      const rail = {
        position: getComputedStyle(document.querySelector('.dots')).position,
        width: Math.round(dots.width),
        padLeft: parseFloat(contStyle.paddingLeft),
        padRight: parseFloat(contStyle.paddingRight)
      };
      const zooms = slides.map(el => parseFloat(el.querySelector('.container').style.zoom || '1'));
      let minFont = 99;
      for (const el of document.querySelectorAll('.step p, .callout p, .funnel-step__name, .stat__text, .insight__text, .field__label, .calc__cell span')) {
        const fs = parseFloat(getComputedStyle(el).fontSize);
        const z = parseFloat(el.closest('.container').style.zoom || '1');
        if (el.textContent.trim() && fs * z < minFont) minFont = fs * z;
      }
      const headOverlap = slides.filter(el => {
        const head = el.querySelector('.section__head');
        const body = el.querySelector('.slide__body');
        if (!head || !body) return false;
        const first = body.firstElementChild;
        return first && first.getBoundingClientRect().top < head.getBoundingClientRect().bottom - 1;
      }).map(el => el.id);
      return { over, maxOverlap: Math.round(maxOverlap * 10) / 10, rail,
               minZoom: Math.min(...zooms), minFont: Math.round(minFont * 10) / 10, headOverlap };
    });
    check(`${w}×${h}: все 7 слайдов влезают в экран телефона`, res.over.length === 0 ? 'да' : res.over.join(','), 'да');
    check(`${w}×${h}: точки — оверлей, место в разметке не резервируют`,
      res.rail.position === 'fixed' && res.rail.width <= 22 ? 'да' : JSON.stringify(res.rail), 'да');
    check(`${w}×${h}: боковые отступы контента симметричны`,
      Math.abs(res.rail.padLeft - res.rail.padRight) <= 1 && res.rail.padLeft > 0 ? 'да' : JSON.stringify(res.rail), 'да');
    check(`${w}×${h}: текст не уходит под точки сильнее 4 px`, res.maxOverlap <= 4 ? 'да' : `${res.maxOverlap} px`, 'да');
    check(`${w}×${h}: масштаб не мельче 0.8`, res.minZoom >= 0.8, true);
    check(`${w}×${h}: основной текст не мельче 9 px`, res.minFont >= 9, true);
    check(`${w}×${h}: контент не налезает на заголовок`, res.headOverlap.length === 0 ? 'да' : res.headOverlap.join(','), 'да');
  }
  // стабильность вёрстки на телефоне (там другой перенос строк — скачки проявляются именно тут)
  await page.setViewport({ width: 360, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await wait(900);
  await checkStability('моб. 360×780: ');
  await page.click('.dots__dot[data-target="flow"]');
  await wait(900);
  await page.click('.slide.is-active [data-month="august"]');
  await wait(400);

  // ещё один мобильный размер: именно тут вылезал скачок из-за переноса подписи
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await wait(900);
  await checkStability('моб. 412×915: ');
  await page.click('.dots__dot[data-target="flow"]');
  await wait(900);
  await page.click('.slide.is-active [data-month="august"]');
  await wait(400);

  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await wait(500);

  // --- 8. Мобильный вид 360px
  await page.setViewport({ width: 360, height: 780, deviceScaleFactor: 2 });
  await page.goto(URL, { waitUntil: 'load' });
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    bodyScrollW: document.body.scrollWidth
  }));
  check('моб. 360: нет горизонтального скролла',
    overflow.scrollW <= overflow.innerW + 1 && overflow.bodyScrollW <= overflow.innerW + 1,
    true);
  console.log('   scrollWidth=' + overflow.scrollW + ' innerWidth=' + overflow.innerW);

  for (const sel of ['#flow', '#funnel', '#speed', '#calc', '#decision']) {
    await page.$eval(sel, el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await new Promise(r => setTimeout(r, 350));
    await page.screenshot({ path: `${OUT}/mobile${sel.replace('#', '_')}.png` });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await new Promise(r => setTimeout(r, 300));
  await page.screenshot({ path: `${OUT}/mobile_hero.png` });
  await click('#openRec');
  await new Promise(r => setTimeout(r, 400));
  await page.screenshot({ path: `${OUT}/mobile_modal.png` });

  // --- 9. Ошибки консоли
  check('нет ошибок в консоли', errors.length === 0 ? 'нет' : errors.join(' | '), 'нет');

  const failed = results.filter(r => !r.ok);
  console.log(`\nИТОГО: ${results.length - failed.length}/${results.length} проверок пройдено`);
  if (failed.length) console.log('ПРОВАЛЫ: ' + failed.map(f => f.name).join('; '));

  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('RUN ERROR', e); process.exit(2); });
