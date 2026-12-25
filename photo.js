// A local, deterministic illustration. Only the Copy button writes to the clipboard.
(() => {
  const text = {
    'zh-CN': {
      title: '周六还在南出口见吗？',
      intro: '试着取消勾选「朋友的新消息」，看看回答有什么变化。',
      demo: '预设问答 · 无需模型',
      inputs: '参考笔记',
      names: ['原计划', '朋友的新消息'],
      files: ['周六拍摄计划.md', '集合变更通知.md'],
      quotes: [
        ['周六 15:00 在车站南出口集合。', '沿海边栈道走到灯塔，18:10 拍日落。'],
        ['南出口临时封闭，周六改为 15:30 在车站大厅的时钟下集合。', '沿海边栈道步行到灯塔的路线不变。我们在 18:10 拍日落，记得带三脚架和备用电池。'],
      ],
      lead: ['按原计划，周六 ', '不在南出口了。周六 '],
      meet: ['15:00 在车站南出口见。', '15:30 在车站大厅的时钟下见。'],
      change: '比原来晚半小时。18:10 照旧在灯塔拍日落。',
      sunset: '沿栈道走到灯塔，18:10 拍日落。',
      none: '选一篇或两篇笔记，看看回答。',
      sources: '查看原文',
      line: n => '第 ' + n + ' 行',
      range: n => '第 ' + n + '–' + (n + 2) + ' 行',
      reminder: '加一条待办',
      task: '周五晚上给相机充电',
      copy: '复制 Markdown',
      copied: '已复制',
      manual: '请手动复制下方内容',
    },
    en: {
      title: 'Still meeting at the south exit on Saturday?',
      intro: 'A friend sent an update. Uncheck it to see how the answer changes.',
      demo: 'Sample answers · No model needed',
      inputs: 'Use these notes',
      names: ['Original plan', 'Friend’s update'],
      files: ['Saturday shoot.md', 'Meeting update.md'],
      quotes: [
        ['Meet at the south exit of the station at 15:00 on Saturday.', 'Walk along the boardwalk to the lighthouse for sunset at 18:10.'],
        ['The south exit is closed. Meet under the clock in the station hall at 15:30 on Saturday instead.', 'We’ll still walk along the boardwalk to the lighthouse for sunset at 18:10. Bring a tripod and a spare battery.'],
      ],
      lead: ['The plan says to meet ', 'No. Meet '],
      meet: ['at the south exit at 15:00.', 'under the clock in the station hall at 15:30.'],
      change: 'That’s half an hour later. Sunset at the lighthouse is still on for 18:10.',
      sunset: 'Walk along the boardwalk to the lighthouse for sunset at 18:10.',
      none: 'Select one or both notes to see an answer.',
      sources: 'Read the source',
      line: n => 'Line ' + n,
      range: n => 'Lines ' + n + '–' + (n + 2),
      reminder: 'Add to checklist',
      task: 'Charge the camera on Friday night',
      copy: 'Copy Markdown',
      copied: 'Copied',
      manual: 'Select and copy the text below',
    },
  };

  const icon = path => '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + path + '</svg>';
  const file = icon('<path d="M5 3h9l5 5v13H5z M14 3v5h5 M9 12h6 M9 16h5"/>');
  const copy = icon('<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M5 16H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>');
  const done = icon('<path d="m5 12 4 4 10-10"/>');
  const coast = `
    <svg class="ph-coast" viewBox="0 0 270 90" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
      <circle cx="91" cy="47" r="22" fill="#e7a155" stroke="none" opacity=".54"/>
      <path d="M14 67h111m-80 7h47m16 0h29m-69 6h38M31 63c16-4 24-10 43-5l8 2 8-1 24 8M120 58l19-5 8 1 13-4 27 9"/>
      <path d="M123 23q5-1 8 3 2-5 8-6m3 13q5 0 7 3 3-4 9-4M167 72l-12-2 14-4 5-4 8 1 9-6h15l16 5 8-2 13 7h15m-59 4h30m-48 7h21"/>
      <path d="M189 57l4-28h12l4 28 M191 29h16v-3h-16z M194 26v-8h10v8 M192 18l7-6 7 6z M199 12V7 M198 20v3 M200 49v-3 M197 38v-3M212 59v-9h12v12m-15-12 9-6 9 6"/>
      <path d="M194 30h10l.75 5h-11.5z" fill="currentColor" stroke="none"/>
    </svg>`;

  // A source is either included as a whole or excluded from answer and export.
  const selected = [true, true];
  let active = 1;
  let includeTask = false;
  window.renderPhoto = lang => {
    const root = document.getElementById('photo');
    if (!root) return;
    const t = lang === 'zh-CN' ? text[lang] : text.en;
    root.lang = t === text.en ? 'en' : 'zh-CN';
    root.setAttribute('aria-labelledby', 'ph-title');
    root.innerHTML = `
      <div class="ph-head">
        <div>
          <h2 id="ph-title">${t.title}</h2>
          <p>${t.intro}</p>
        </div>
        ${coast}
      </div>
      <div class="ph-sheet">
        <div class="ph-inputs" role="group" aria-label="${t.inputs}">
          ${t.names.map((name, i) => `<label><input type="checkbox" data-note="${i}" ${selected[i] ? 'checked' : ''}>${name}</label>`).join('')}
          <small>${t.demo}</small>
        </div>
        <div class="ph-body">
          <div class="ph-answer">
            <div class="ph-text" role="status" aria-atomic="true"></div>
            <div class="ph-refs" role="group" aria-label="${t.sources}">
              <span>${t.sources}</span>
              ${t.names.map((name, i) => `<button type="button" data-ref="${i}" aria-controls="ph-quote">${file}${name}</button>`).join('')}
            </div>
          </div>
          <div id="ph-quote" aria-live="polite" aria-atomic="true"></div>
        </div>
        <div class="ph-footer">
          <label><input type="checkbox" data-task aria-label="${t.reminder} · ${t.task}" ${includeTask ? 'checked' : ''}><span>${t.reminder}</span>${t.task}</label>
          <button type="button" class="ph-copy" aria-live="polite"></button>
        </div>
        <div class="ph-manual" hidden>
          <label>${t.manual}<textarea readonly rows="6"></textarea></label>
        </div>
      </div>`;
    const get = selector => root.querySelector(selector);
    const refs = get('.ph-refs');
    const quote = get('#ph-quote');
    const answer = get('.ph-text');
    const task = get('[data-task]');
    const button = get('.ph-copy');
    const manual = get('.ph-manual');
    const lines = [3, 5];
    let revision = 0;

    function resetCopy() {
      revision++;
      button.innerHTML = copy + t.copy;
      manual.hidden = true;
      manual.querySelector('textarea').value = '';
    }

    function showQuote() {
      refs.querySelectorAll('button').forEach((ref, i) => {
        ref.hidden = !selected[i];
        ref.setAttribute('aria-pressed', String(i === active));
      });
      quote.innerHTML = selected[active] ? `
        <div class="ph-file">${file}${t.files[active]}</div>
        ${t.quotes[active].map((passage, i) => {
          const n = lines[active] + 2 * i;
          return `<p><span aria-label="${t.line(n)}">${n}</span><span>${passage}</span></p>`;
        }).join('')}` : '';
    }

    function refresh() {
      const last = selected.lastIndexOf(true);
      active = last;
      const empty = last < 0;
      button.disabled = task.disabled = empty;
      refs.hidden = quote.hidden = empty;
      answer.innerHTML = empty ? t.none : `
        <p>${t.lead[last]}<strong>${t.meet[last]}</strong></p>
        <p>${selected.every(Boolean) ? t.change : t.sunset}</p>`;
      showQuote();
      resetCopy();
    }

    root.querySelectorAll('[data-note]').forEach((input, i) => {
      input.onchange = () => {
        selected[i] = input.checked;
        refresh();
      };
    });
    refs.querySelectorAll('button').forEach((ref, i) => {
      ref.onclick = () => {
        active = i;
        showQuote();
      };
    });
    task.onchange = () => {
      includeTask = task.checked;
      resetCopy();
    };
    button.onclick = async () => {
      const current = ++revision;
      const sections = ['## ' + t.title, ...Array.from(answer.querySelectorAll('p'), p => p.textContent)];
      if (includeTask) sections.push('- [ ] ' + t.task);
      selected.forEach((on, i) => {
        if (on) sections.push('**' + t.files[i] + '** · ' + t.range(lines[i]) + '\n\n> ' + t.quotes[i].join('\n>\n> '));
      });
      const md = sections.join('\n\n');
      try {
        await navigator.clipboard.writeText(md);
        if (current !== revision) return;
        manual.hidden = true;
        button.innerHTML = done + t.copied;
      } catch {
        if (current !== revision || !manual.isConnected) return;
        manual.hidden = false;
        const field = manual.querySelector('textarea');
        field.value = md;
        field.focus();
        field.select();
      }
    };
    refresh();
  };
})();
