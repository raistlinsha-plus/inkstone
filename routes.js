// Preserve old demo URLs and give link unfurlers a localized static page.
(() => {
  const url = new URL(location.href);
  const lang = url.searchParams.get('lang');
  const hereZh = document.documentElement.lang === 'zh-CN';
  const zh = lang ? /^zh/i.test(lang) : hereZh || /^zh/i.test(navigator.language);
  const legacy = new Set(['workbench','knowledge','reading','case-m02','try-question','qa-demo',
    'brief-demo','draft-demo','meeting-sample','browser-tour','task-demo','desktop-trial',
    'photo-note','desktop-map','companions','current-reports','source','resources','trial-links',
    'questions','sample-links','workbench-feedback','status','workbench-preview','case-links']);
  const route = () => {
    if (legacy.has(location.hash.slice(1))) {
      location.replace('examples.html?lang=' + (zh ? 'zh-CN' : 'en') + location.hash);
    } else if (hereZh !== zh) {
      const next = new URL(zh ? 'zh.html' : 'index.html', url);
      next.search = url.search;
      next.hash = location.hash;
      location.replace(next);
    }
  };
  route();
  window.addEventListener('hashchange', route);
})();
