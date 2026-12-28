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

  const rail = document.getElementById('gift-rail');
  const controls = document.querySelector('.honey-controls');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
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
})();
