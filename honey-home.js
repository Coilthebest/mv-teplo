'use strict';
(() => {
  const menu = document.querySelector('.honey-menu');
  document.addEventListener('click', event => {
    if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
  });
  document.addEventListener('focusin', event => {
    if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });

  // Catalogue and offer carousels support native horizontal swiping.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function connectRail(id, selector) {
    const rail = document.getElementById(id);
    const controls = document.querySelector(selector);
    if (!rail || !controls) return;
    controls.hidden = false;
    controls.addEventListener('click', event => {
      const button = event.target.closest('[data-gift-slide]');
      if (!button) return;
      const step = rail.children[1].offsetLeft - rail.children[0].offsetLeft;
      const max = rail.scrollWidth - rail.clientWidth;
      const direction = Number(button.dataset.giftSlide);
      let left = rail.scrollLeft + step * direction;
      if (direction > 0 && rail.scrollLeft >= max - 2) left = 0;
      if (direction < 0 && rail.scrollLeft <= 2) left = max;
      rail.scrollTo({left, behavior: reducedMotion.matches ? 'instant' : 'smooth'});
    });
  }
  connectRail('gift-rail', '.honey-controls');
  connectRail('set-rail', '.set-controls');

  // Product pages point to the existing home-page cart, including its saved items.
  if (window.location?.hash === '#cart-dialog' && window.TeploCart) {
    window.TeploCart.open().then(() => {
      history.replaceState(history.state, '', location.pathname + location.search);
    });
  }
})();
