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
  const friend = get('friend');
  const portrait = friend.previousElementSibling;
  const cat = portrait.alt;
  friend.addEventListener('click', () => {
    const showDragon = portrait.src.endsWith('motuan.png');
    portrait.src = showDragon ? 'downloads/v3/study-aji.png' : 'downloads/v3/study-motuan.png';
    portrait.alt = showDragon ? friend.dataset.alt : cat;
    friend.textContent = showDragon ? friend.dataset.cat : friend.dataset.dragon;
  });
  const translated = get('lang').href;
  const syncAnchor = () => { get('lang').href = translated + location.hash; };
  window.addEventListener('hashchange', syncAnchor);
  syncAnchor();
  window.renderPhoto(document.documentElement.lang);
})();
