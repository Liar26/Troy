(() => {
  window.mountMedusaStory = (page) => {
    const header = document.querySelector('.site-header');
    const menu = page.querySelector('.medusa-menu');
    const controller = new AbortController();
    const { signal } = controller;
    const priorId = header.id;
    if (!priorId) header.id = 'medusa-site-header';
    menu.setAttribute('aria-controls', header.id);
    const setOpen = open => {
      page.toggleAttribute('data-menu-open', open);
      menu.setAttribute('aria-expanded', String(open));
      menu.textContent = open ? 'Close menu' : 'Menu';
    };
    menu.addEventListener('click', () => {
      const open = !page.hasAttribute('data-menu-open');
      setOpen(open);
      if (open) header.querySelector('a')?.focus();
    }, { signal });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !page.hasAttribute('data-menu-open')) return;
      setOpen(false);
      menu.focus();
    }, { signal });
    const measureHeader = () => page.style.setProperty('--medusa-header-height', header.getBoundingClientRect().height + 'px');
    const observer = new ResizeObserver(measureHeader);
    observer.observe(header);
    measureHeader();
    return () => {
      observer.disconnect();
      controller.abort();
      if (!priorId) header.removeAttribute('id');
    };
  };
})();
