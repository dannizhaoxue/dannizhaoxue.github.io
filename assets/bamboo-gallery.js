/* Native scroll-snap photograph galleries. No autoplay or remote dependencies. */
(() => {
  'use strict';
  if (window.DanniBambooGallery?.init) { window.DanniBambooGallery.init(); return; }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function init(scope = document) {
    scope.querySelectorAll('[data-bamboo-gallery]').forEach(gallery => {
      if (gallery.hasAttribute('data-gallery-ready')) return;
      const track = gallery.querySelector('[data-gallery-track]');
      const slides = [...track.children];
      if (!slides.length) return;
      const controls = gallery.querySelector('[data-gallery-controls]');
      const rail = gallery.querySelector('[data-gallery-thumbnails]');
      const thumbnails = [...rail.querySelectorAll('[data-gallery-index]')];
      const selectors = [...gallery.querySelectorAll('[data-gallery-index]')];
      const previous = gallery.querySelector('[data-gallery-previous]');
      const next = gallery.querySelector('[data-gallery-next]');
      const counter = gallery.querySelector('[data-gallery-counter]');
      const caption = gallery.querySelector('[data-gallery-caption-current]');
      let current = 0, frame = 0, width = 0;
      const clamp = index => Math.max(0, Math.min(slides.length - 1, index));
      const position = index => slides[index].offsetLeft - slides[0].offsetLeft;

      function keepThumbnailVisible() {
        const thumb = thumbnails[current];
        if (!thumb) return;
        const box = thumb.getBoundingClientRect(), viewport = rail.getBoundingClientRect();
        const horizontal = getComputedStyle(rail).flexDirection === 'row';
        const delta = horizontal
          ? box.left < viewport.left ? box.left - viewport.left : box.right > viewport.right ? box.right - viewport.right : 0
          : box.top < viewport.top ? box.top - viewport.top : box.bottom > viewport.bottom ? box.bottom - viewport.bottom : 0;
        if (Math.abs(delta) < 1) return;
        rail.scrollBy({left: horizontal ? delta : 0, top: horizontal ? 0 : delta, behavior: reducedMotion.matches ? 'auto' : 'smooth'});
      }

      function update(index) {
        index = clamp(index);
        const followingFocus = track.contains(document.activeElement) && document.activeElement !== track;
        current = index;
        gallery.dataset.galleryCurrent = String(index + 1);
        selectors.forEach(button => {
          if (Number(button.dataset.galleryIndex) === index) button.setAttribute('aria-current', 'true');
          else button.removeAttribute('aria-current');
        });
        slides.forEach((slide, i) => { slide.querySelector('a').tabIndex = i === index ? 0 : -1; });
        if (followingFocus) slides[index].querySelector('a').focus({preventScroll: true});
        slides.forEach((slide, i) => { slide.setAttribute('aria-hidden', String(i !== index)); });
        previous.disabled = index === 0;
        next.disabled = index === slides.length - 1;
        counter.textContent = `${index + 1} / ${slides.length}`;
        counter.setAttribute('aria-label', `Image ${index + 1} of ${slides.length}`);
        caption.textContent = slides[index].dataset.galleryCaption;
        keepThumbnailVisible();
      }

      function updateFromScroll() {
        frame = 0;
        if (!track.clientWidth) return;
        update(Math.round(track.scrollLeft / track.clientWidth));
      }
      function scheduleUpdate() { if (!frame) frame = requestAnimationFrame(updateFromScroll); }
      function goTo(index) {
        index = clamp(index);
        track.scrollTo({left: position(index), behavior: reducedMotion.matches ? 'auto' : 'smooth'});
        if (reducedMotion.matches || Math.abs(track.scrollLeft - position(index)) < 1) update(index);
      }
      previous.addEventListener('click', () => goTo(current - 1));
      next.addEventListener('click', () => goTo(current + 1));
      selectors.forEach(button => button.addEventListener('click', () => goTo(Number(button.dataset.galleryIndex))));
      track.addEventListener('scroll', scheduleUpdate, {passive: true});
      track.addEventListener('scrollend', updateFromScroll);
      gallery.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.target.matches('input, textarea, select, [contenteditable]')) return;
        const inThumbnails = rail.contains(event.target);
        let target;
        if (event.key === 'ArrowLeft' || (inThumbnails && event.key === 'ArrowUp')) target = current - 1;
        if (event.key === 'ArrowRight' || (inThumbnails && event.key === 'ArrowDown')) target = current + 1;
        if (event.key === 'Home') target = 0;
        if (event.key === 'End') target = slides.length - 1;
        if (target === undefined) return;
        event.preventDefault();
        target = clamp(target);
        if (inThumbnails) thumbnails[target].focus({preventScroll: true});
        goTo(target);
      });
      gallery.setAttribute('data-gallery-ready', 'true');
      controls.hidden = false;
      rail.hidden = false;
      new ResizeObserver(() => {
        gallery.style.setProperty('--bamboo-gallery-stage-height', `${track.getBoundingClientRect().height}px`);
        if (width !== track.clientWidth) {
          width = track.clientWidth;
          track.scrollTo({left: position(current), behavior: 'auto'});
        }
        keepThumbnailVisible();
      }).observe(track);
      update(0);
    });
  }
  window.DanniBambooGallery = {init};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init(), {once: true});
  else init();
})();
