(() => {
  'use strict';

  const host = document.querySelector('[data-labjs-section="main"]');
  const { version, freeBoxes, conditions, products } = window.mysteryBoxStudy;
  const basketSize = 2;
  const boxSize = 3;
  const catalog = Object.fromEntries(['warm', 'cold'].map(
    category => [category, products.filter(item => item.social === category)],
  ));
  const conditionNames = Object.keys(conditions);
  const requestedCondition = new URLSearchParams(location.search).get('group');
  const isForced = conditionNames.includes(requestedCondition);
  const group = isForced ? requestedCondition : randomItem(conditionNames);
  const probability = conditions[group];
  const participant = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte =>
    byte.toString(16).padStart(2, '0')).join('');
  const session = {
    study_version: version,
    participant_id: participant,
    condition: group,
    p_social_warm: probability,
    assignment: isForced ? 'forced_preview' : 'random',
  };

  function randomItem(items) {
    return items[Math.floor(Math.random() * items.length)];
  }

  function ids(items) {
    return items.map(item => item.id);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function drawBox(basket) {
    const excluded = new Set(ids(basket));
    return Array.from({ length: boxSize }, () => {
      const category = Math.random() < probability ? 'warm' : 'cold';
      const item = randomItem(catalog[category].filter(product => !excluded.has(product.id)));
      excluded.add(item.id);
      return item;
    });
  }

  function button(label, action, style = 'primary') {
    return `<button type="button" class="button button-${style}" data-action="${action}">${label}</button>`;
  }

  function panel({ title, eyebrow = '', body, compact = false }) {
    return `<section class="panel ${compact ? 'panel-narrow' : ''}" aria-labelledby="screen-title">
      ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
      <h1 id="screen-title" tabindex="-1">${title}</h1>
      ${body}
    </section>`;
  }

  function photo(item) {
    return `<img src="${escapeHtml(item.image)}" alt="" draggable="false">`;
  }

  function basketPreview(basket) {
    return `<section class="basket-preview" aria-label="Ваша корзина">
      <h2>Ваша корзина <span>${basket.length} из ${basketSize}</span></h2>
      <ul class="basket-items">
        ${basket.map(item => `<li>${photo(item)}<span>${escapeHtml(item.name)}</span></li>`).join('')}
      </ul>
    </section>`;
  }

  function productCard(item, location) {
    return `<button type="button" class="product ${location === 'basket' ? 'product-compact' : ''}"
      data-item="${escapeHtml(item.id)}" aria-pressed="false">
      <span class="product-photo">${photo(item)}</span>
      <span class="product-name">${escapeHtml(item.name)}</span>
      <span class="check" aria-hidden="true">✓</span>
    </button>`;
  }

  async function preloadCatalog() {
    const allIds = new Set(ids(products));
    if (products.length !== allIds.size ||
        catalog.warm.length + catalog.cold.length !== products.length ||
        Object.values(catalog).some(items => items.length < boxSize + basketSize)) {
      throw new Error('В каталоге нужны уникальные ID и минимум пять товаров каждой социальной категории.');
    }

    await Promise.all(products.map(item => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = resolve;
      image.onerror = () => reject(new Error(`Не удалось загрузить изображение ${item.image}`));
      image.src = item.image;
    })));
  }

  async function runStudy() {
    if (!window.lab) throw new Error('Проверьте наличие файла lib/lab.js.');
    await preloadCatalog();

    const datastore = new lab.data.Store();

    async function screen(eventName, content, data, bind) {
      host.inert = true;
      const component = new lab.html.Screen({
        title: eventName,
        content,
        datacommit: false,
        data: { ...session, event: eventName, ...data },
      });

      const result = await new Promise((resolve, reject) => {
        component.on('show', () => {
          let settled = false;
          let hidden = document.hidden;
          const trackVisibility = () => { hidden ||= document.hidden; };
          document.addEventListener('visibilitychange', trackVisibility);

          function finish(response, event, details = {}, value = response) {
            if (settled) return;
            settled = true;
            host.inert = true;
            document.removeEventListener('visibilitychange', trackVisibility);
            Object.assign(component.data, details, { page_hidden: hidden });
            component.respond(response, {
              timestamp: event.timeStamp,
              action: 'button_click',
            }).then(() => {
              datastore.commit(component.data);
              resolve(value);
            }).catch(reject);
          }

          bind(finish);
          host.inert = false;
          host.querySelector('h1').focus({ preventScroll: true });
          window.scrollTo(0, 0);
        });
        component.run().catch(reject);
      });
      return { result, duration: component.data.duration };
    }

    function bindActions(finish) {
      host.querySelectorAll('[data-action]').forEach(control => {
        control.addEventListener('click', event => finish(control.dataset.action, event));
      });
    }

    await screen('instructions', panel({
      title: 'Соберите свою корзину',
      body: `<p class="lead">Представьте, что вы выбираете товары для себя в интернет-магазине. В каждом боксе три товара. В корзине помещаются ровно два.</p>
        <ol class="instructions">
          <li><span>Из первого бокса выберите два товара.</span></li>
          <li><span>Откройте ещё два бесплатных бокса. После каждого можете сохранить товары из корзины или заменить их новыми.</span></li>
          <li><span>После третьего бокса решите, закончить с текущей корзиной или открыть ещё один бокс. При таком повторе корзина очистится, и вы соберёте её заново.</span></li>
        </ol>
        <div class="actions">${button('Начать задание', 'start')}</div>`,
      compact: true,
    }), {}, bindActions);

    let basket = [];
    let boxes = 0;
    let riskCount = 0;
    let firstRiskResponse;
    let firstRiskDuration;
    const shown = { warm: 0, cold: 0 };
    const added = { warm: 0, cold: 0 };

    async function selectProducts(phase) {
      const previous = basket;
      const presented = drawBox(previous);
      boxes += 1;
      const selection = new Set(ids(previous));
      const detail = Object.fromEntries(presented.flatMap((item, index) => [
        [`shown_${index + 1}_id`, item.id],
        [`shown_${index + 1}_social`, item.social],
      ]));
      const choice = await screen('product_choice', panel({
        title: previous.length ? 'Что оставить в корзине?' : 'Выберите два товара',
        eyebrow: phase === 'free' ? `Бесплатный бокс ${boxes} из ${freeBoxes}` : 'Новый бокс',
        body: `<p class="lead">${previous.length
          ? 'Оставьте два товара. Чтобы добавить новый, сначала снимите отметку с прежнего.'
          : phase === 'risk' ? 'Корзина очищена. Выберите два товара из нового бокса.'
            : 'Отметьте два товара, которые хотите сохранить в корзине.'}</p>
          <div class="selection-layout ${previous.length ? 'selection-with-basket' : ''}">
            <section aria-label="Товары из бокса">
              <h2 class="section-title">В боксе</h2>
              <div class="product-grid">
                ${presented.map(item => productCard(item, 'box')).join('')}
              </div>
            </section>
            ${previous.length ? `<section class="basket-editor" aria-label="Товары из корзины">
              <h2 class="section-title">Из вашей корзины</h2>
              <div class="product-grid product-grid-compact">
                ${previous.map(item => productCard(item, 'basket')).join('')}
              </div>
            </section>` : ''}
          </div>
          <div class="actions choice-footer">
            <p class="selection-status" role="status" aria-live="polite"></p>
            ${button('Сохранить выбор', 'save')}
          </div>`,
      }), {
        phase,
        box_index: boxes,
        risk_repeat_index: riskCount,
        basket_before_ids: ids(previous),
        shown_warm_count: presented.filter(item => item.social === 'warm').length,
        ...detail,
      }, finish => {
        const cards = [...host.querySelectorAll('[data-item]')];
        const status = host.querySelector('.selection-status');
        const save = host.querySelector('[data-action="save"]');

        function update() {
          cards.forEach(card => card.setAttribute('aria-pressed', selection.has(card.dataset.item)));
          status.textContent = `Выбрано ${selection.size} из ${basketSize}`;
          save.disabled = selection.size !== basketSize;
        }

        cards.forEach(card => card.addEventListener('click', () => {
          const id = card.dataset.item;
          if (selection.has(id)) {
            selection.delete(id);
          } else if (selection.size < basketSize) {
            selection.add(id);
          } else {
            status.textContent = 'Чтобы добавить товар, снимите одну из двух отметок.';
            return;
          }
          update();
        }));

        save.addEventListener('click', event => {
          if (selection.size !== basketSize) return;
          const saved = [...previous, ...presented].filter(item => selection.has(item.id));
          const newlySaved = presented.filter(item => selection.has(item.id));
          const slotSelections = Object.fromEntries(presented.map((item, index) =>
            [`shown_${index + 1}_selected`, selection.has(item.id) ? 1 : 0]));
          finish('saved', event, {
            ...slotSelections,
            basket_after_ids: ids(saved),
            basket_after_warm_count: saved.filter(item => item.social === 'warm').length,
            added_ids: ids(newlySaved),
            added_warm_count: newlySaved.filter(item => item.social === 'warm').length,
            removed_ids: ids(previous.filter(item => !selection.has(item.id))),
          }, saved);
        });
        update();
      });
      basket = choice.result;
      presented.forEach(item => {
        shown[item.social] += 1;
        if (selection.has(item.id)) added[item.social] += 1;
      });
    }

    for (let index = 1; index <= freeBoxes; index += 1) {
      await screen('free_open', panel({
        title: index === 1 ? 'Откройте первый бокс' : 'Откройте следующий бокс',
        eyebrow: `Бесплатный бокс ${index} из ${freeBoxes}`,
        compact: true,
        body: `${index === 1
          ? '<div class="parcel" aria-hidden="true"></div><p class="lead">Внутри три товара.</p>'
          : basketPreview(basket)}
          <div class="actions">${button('Открыть бокс', 'open')}</div>`,
      }), { phase: 'free', box_index: index }, bindActions);
      await selectProducts('free');
    }

    while (true) {
      const decision = await screen('risk_decision', panel({
        title: 'Открыть ещё один бокс?',
        body: `<p class="callout">При открытии все товары из текущей корзины исчезнут. Вы сможете выбрать два товара из нового бокса.</p>
          ${basketPreview(basket)}
          <div class="actions decision-actions">
            ${button('Да, открыть', 'yes', 'neutral')}
            ${button('Нет, завершить', 'no', 'neutral')}
          </div>`,
        compact: true,
      }), {
        phase: 'risk',
        risk_decision_index: riskCount + 1,
        next_box_index: boxes + 1,
        basket_before_ids: ids(basket),
        basket_before_warm_count: basket.filter(item => item.social === 'warm').length,
      }, finish => {
        host.querySelectorAll('[data-action]').forEach(control => {
          control.addEventListener('click', event => finish(control.dataset.action, event, {
            lost_ids: control.dataset.action === 'yes' ? ids(basket) : [],
          }));
        });
      });

      if (riskCount === 0) {
        firstRiskResponse = decision.result;
        firstRiskDuration = decision.duration;
      }
      if (decision.result === 'no') break;
      riskCount += 1;
      basket = [];
      await selectProducts('risk');
    }

    datastore.commit({
      ...session,
      event: 'summary',
      free_openings: freeBoxes,
      risky_repeats: riskCount,
      total_openings: boxes,
      first_risk_response: firstRiskResponse,
      first_risk_rt_ms: firstRiskDuration,
      final_basket_ids: ids(basket),
      final_basket_warm_count: basket.filter(item => item.social === 'warm').length,
      total_shown_warm: shown.warm,
      total_shown_cold: shown.cold,
      total_added_warm: added.warm,
      total_added_cold: added.cold,
    });

    const end = new lab.html.Screen({
      title: 'complete',
      datacommit: false,
      content: panel({
        title: 'Задание завершено',
        body: `<p class="lead">Спасибо за участие.</p>
          ${basketPreview(basket)}
          <div class="actions">${button('Скачать данные CSV', 'download')}</div>`,
        compact: true,
      }),
    });
    end.on('show', () => {
      host.querySelector('[data-action="download"]').addEventListener('click', () => {
        datastore.download('csv', `mystery-box-${participant}.csv`);
      });
      host.inert = false;
      host.querySelector('h1').focus();
    });
    await end.run();
  }

  runStudy().catch(error => {
    console.error(error);
    host.inert = false;
    host.innerHTML = panel({
      title: 'Не удалось запустить задание',
      body: `<p>${escapeHtml(error.message)}</p>`,
      compact: true,
    });
  });
})();
