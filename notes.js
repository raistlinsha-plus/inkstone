(() => {
  const get = id => document.getElementById(id);
  const tabs = [...document.querySelectorAll('[data-img]')];
  const modes = [...document.querySelectorAll('[data-book]')];

  function wire(items, update) {
    for (const [idx, button] of items.entries()) {
      button.addEventListener('click', () => {
        for (const item of items) item.setAttribute('aria-pressed', String(item === button));
        update(button);
      });
      button.addEventListener('keydown', event => {
        const delta = {ArrowLeft:-1, ArrowRight:1}[event.key];
        if (!delta) return;
        event.preventDefault();
        const dest = items[(idx + items.length + delta) % items.length];
        dest.focus();
        dest.click();
      });
    }
  }
  wire(tabs, ({dataset}) => {
    get('shot').src = get('full').href = get('zoom').href = dataset.img;
    get('shot').alt = get('caption').textContent = dataset.description;
  });
  wire(modes, button => {
    for (const item of modes)
      get(item.getAttribute('aria-controls')).hidden = item !== button;
  });
  // These are two independent example edits. Switching views must not apply either.
  const review = document.querySelector('.change-tabs');
  if (review) {
    const targets = [...review.querySelectorAll('button')];
    const paneFor = button => get(button.getAttribute('aria-controls'));
    wire(targets, active => {
      for (const button of targets) paneFor(button).hidden = button !== active;
    });
    for (const [index, button] of targets.entries()) {
      const pane = paneFor(button);
      const actions = pane.querySelector('.change-actions');
      const confirm = actions.querySelector('button');
      const receipt = actions.querySelector('output');
      const label = pane.querySelector('[data-saved]');
      const original = label.textContent;
      const update = confirm.textContent;
      pane.hidden = index !== 0;
      actions.hidden = false;
      confirm.addEventListener('click', () => {
        const saved = pane.classList.toggle('saved');
        button.classList.toggle('saved', saved);
        confirm.textContent = saved ? confirm.dataset.undo : update;
        label.textContent = saved ? label.dataset.saved : original;
        receipt.textContent = saved ? receipt.dataset.saved : receipt.dataset.undone;
      });
    }
    review.hidden = false;
  }
  const exercise = document.querySelector('.work-trial');
  if (exercise) {
    const controls = exercise.querySelector('.work-modes');
    const choices = Array.from(controls.querySelectorAll('button'));
    const checks = Array.from(exercise.querySelectorAll('input'));
    const count = exercise.querySelector('output');
    const reset = get('work-reset');
    controls.hidden = reset.hidden = false;
    const patch=exercise.querySelector('.revision-sample');
    const apply=patch.querySelector('button');
    const state=patch.querySelector('[aria-live]');
    function edit(changed) {
      apply.textContent=changed?apply.dataset.undo:apply.dataset.update;
      state.textContent=changed?state.dataset.done:state.dataset.start;
      patch.classList.toggle('applied',changed);
    }
    apply.addEventListener('click',()=>edit(!patch.classList.contains('applied')));
    wire(choices, active => {
      patch.hidden=active!==choices[2];
      exercise.querySelector('fieldset').hidden=!patch.hidden;
      count.hidden=!patch.hidden;
      for (const choice of choices)
        get(choice.getAttribute('aria-controls')).hidden = choice !== active;
    });
    function updateCount() {
      const selected = checks.filter(box => box.checked).length;
      count.textContent = selected ? count.dataset.total.replace('#', selected) : count.dataset.none;
    }
    exercise.addEventListener('change', updateCount);
    reset.addEventListener('click', () => {
      edit(false);
      choices[1].click();
      for (const box of checks) box.checked = box.defaultChecked;
      updateCount();
    });
    updateCount();
  }
  const sample = document.querySelector('.sample-modes');
  if (sample) {
    const buttons = Array.from(sample.querySelectorAll('button'));
    sample.hidden = false;
    wire(buttons, button => {
      for (const item of buttons) {
        get(item.getAttribute('aria-controls')).hidden = item !== button;
      }
    });
  }
  const trial = get('trial-modes');
  if (trial) {
    trial.hidden = false;
    const buttons = Array.from(trial.querySelectorAll('button'));
    const result = get('trial-result');
    const updated = result.lastElementChild;
    wire(buttons, button => {
      const follow = button === buttons[1];
      for (const child of result.children)
        child.hidden = child === updated ? !follow : follow;
    });
  }
  const tip = get('done').textContent;
  get('charge').addEventListener('change', event => {
    get('done').textContent = event.target.checked ? get('done').dataset.on : tip;
  });
  // Each comparison keeps the full-size link and the alternate label in sync.
  for (const demo of document.querySelectorAll('.view-pair')) {
    const picture = demo.querySelector('img');
    const full = demo.querySelector('a');
    const button = demo.querySelector('button');
    const first = picture.getAttribute('src');
    let showingNext = false;
    button.hidden = false;
    button.addEventListener('click', () => {
      showingNext = !showingNext;
      picture.src = full.href = showingNext ? button.dataset.other : first;
      picture.alt = showingNext ? button.dataset.next : button.dataset.prev;
      button.textContent = showingNext ? button.dataset.prev : button.dataset.next;
    });
  }
  const translated = get('lang').href;
  const syncAnchor = () => { get('lang').href = translated + location.hash; };
  window.addEventListener('hashchange', syncAnchor);
  syncAnchor();
  window.renderPhoto(document.documentElement.lang);
})();

// A self-contained walkthrough. No queries or visitor data leave this page.
(() => {
  const choices = [...document.querySelectorAll('[data-clue]')];
  const result = document.getElementById('reading-result');
  if (!result) return;
  choices.forEach((button, i) => {
    button.addEventListener('click', () => {
      for (const choice of choices) choice.setAttribute('aria-pressed', String(choice === button));
      result.textContent = button.dataset.text;
    });
    button.addEventListener('keydown', event => {
      const delta = {ArrowUp:-1, ArrowDown:1}[event.key];
      if (!delta) return;
      event.preventDefault();
      const next = choices[(i + delta + choices.length) % choices.length];
      next.focus();
      next.click();
    });
  });
})();

(() => {
  const button = document.getElementById('brew-copy');
  const code = document.getElementById('brew-command');
  const hint = document.getElementById('brew-hint');
  if (!code || !button || !hint) return;
  const label = button.textContent;
  let reset;
  button.hidden = false;
  button.addEventListener('click', async () => {
    clearTimeout(reset);
    hint.textContent = '';
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = button.dataset.done;
      reset = setTimeout(() => { button.textContent = label; }, 2000);
    } catch {
      button.textContent = label;
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      hint.textContent = button.dataset.manual;
    }
  });
})();
