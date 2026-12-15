// One menu for the X content script and the interactive example in the guide.
// The caller owns positioning, dismissal and what a selection does.
(() => {
  'use strict';

  const formats = [
    ['sticker', 'Sticker', '<path d="M21.7 13.8A10 10 0 1 0 14 21.8l7.7-8Z"/><path d="M14 21.8c-1-5.3 2.4-8.7 7.7-8M8.5 9v1.6M15 9v1.6M6.7 13.6a5.4 5.4 0 0 0 5.3 3.1"/>'],
    ['hd', 'Hd', '<rect x="2" y="3.6" width="20" height="16.8" rx="3.2"/><circle cx="8" cy="9.3" r="1.8"/><path d="m21.5 15.5-4.2-4.1a2 2 0 0 0-2.9 0L6 20"/>'],
    ['mp4', 'Mp4', '<rect x="2" y="5" width="13.5" height="14" rx="2.5"/><path d="M15.5 10.2 22 6.5v11l-6.5-3.7Z"/>'],
  ];

  const styles = `
    :host { color-scheme: light; }
    * { box-sizing: border-box; }
    .panel {
      width: max-content;
      min-width: min(228px, calc(100vw - 16px));
      max-width: min(292px, calc(100vw - 16px));
      padding: 6px;
      border-radius: 15px;
      border: 1px solid #22232b24;
      box-shadow: 0 12px 32px #1b1c2524, 0 2px 6px #1b1c2512;
      background: #fff;
      color: #23232a;
      font: 14px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
      text-align: left;
      user-select: none;
      transform-origin: top center;
    }
    .item {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      min-height: 41px;
      border: 0;
      border-radius: 10px;
      padding: 8px 11px;
      background: transparent;
      font: inherit;
      color: inherit;
      cursor: pointer;
      text-align: inherit;
      transition: background-color 100ms ease, transform 110ms cubic-bezier(.23,1,.32,1);
    }
    svg {
      width: 21px;
      height: 21px;
      flex: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
      fill: none;
    }
    .label { flex: 1; font-weight: 630; }
    .limit { flex: none; color: #63646b; font-size: 12.5px; font-weight: 500; white-space: nowrap; }
    .item:is(:hover, :focus-visible) { background: #ffeb91; }
    .item:is(:hover, :focus-visible) .limit { color: inherit; }
    .item:focus-visible { outline: 2px solid #23232a; outline-offset: -2px; transition: none; }
    .item:active { background: #ffda4a; }
    @media (prefers-reduced-motion: no-preference) {
      .panel { animation: menu-in 135ms cubic-bezier(.23,1,.32,1); }
      .item:active { transform: scale(.98); }
      @keyframes menu-in { from { opacity: 0; transform: scale(.976); } }
    }
    @media (prefers-contrast: more) {
      .panel { border-color: currentColor; }
      .limit { color: inherit; }
    }
  `;

  function mount(host, tr) {
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = styles;
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'menu');
    for (const [mode, key, path] of formats) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'item';
      item.setAttribute('role', 'menuitem');
      item.dataset.mode = mode;
      item.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + path +
        '</svg><span class="label"></span><span class="limit"></span>';
      item.querySelector('.label').textContent = tr('menu' + key);
      item.querySelector('.limit').textContent = tr('badge' + key);
      panel.appendChild(item);
    }
    panel.addEventListener('keydown', (event) => {
      const items = [...panel.children];
      const index = items.indexOf(event.target);
      const destinations = {
        ArrowUp: (index - 1 + items.length) % items.length,
        ArrowDown: (index + 1) % items.length,
        Home: 0,
        End: items.length - 1,
      };
      if (Object.hasOwn(destinations, event.key)) {
        event.preventDefault();
        event.stopPropagation();
        items[destinations[event.key]].focus();
      }
    });
    shadow.append(style, panel);
    return panel;
  }

  globalThis.__XGifMenu = { mount };
})();
