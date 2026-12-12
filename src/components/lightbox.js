import { ICON } from './icons.js';

let lightboxEl = null;
let photos = [];
let index = 0;

function ensureLightbox() {
  if (lightboxEl) return lightboxEl;
  lightboxEl = document.getElementById('lightbox') || document.createElement('div');
  lightboxEl.id = 'lightbox';
  lightboxEl.className = 'lightbox';
  lightboxEl.innerHTML = `
    <div class="lightbox-counter" id="lbCounter"></div>
    <button type="button" class="lightbox-close" id="lbClose" aria-label="Закрыть">${ICON.close}</button>
    <button type="button" class="lightbox-nav prev" id="lbPrev" aria-label="Предыдущее">${ICON.chevronLeft}</button>
    <img id="lbImg" src="" alt="Фото задания" />
    <button type="button" class="lightbox-nav next" id="lbNext" aria-label="Следующее">${ICON.chevronRight}</button>
  `;
  if (!lightboxEl.parentNode) document.body.appendChild(lightboxEl);

  lightboxEl.addEventListener('click', e => {
    if (e.target === lightboxEl) closeLightbox();
  });
  lightboxEl.querySelector('#lbClose').addEventListener('click', closeLightbox);
  lightboxEl.querySelector('#lbPrev').addEventListener('click', e => {
    e.stopPropagation();
    step(-1);
  });
  lightboxEl.querySelector('#lbNext').addEventListener('click', e => {
    e.stopPropagation();
    step(1);
  });

  window.addEventListener('keydown', e => {
    if (!lightboxEl.classList.contains('open')) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });

  return lightboxEl;
}

function renderLightbox() {
  const el = ensureLightbox();
  const img = el.querySelector('#lbImg');
  const counter = el.querySelector('#lbCounter');
  const prev = el.querySelector('#lbPrev');
  const next = el.querySelector('#lbNext');

  img.src = photos[index] || '';
  const multi = photos.length > 1;
  counter.classList.toggle('hidden', !multi);
  prev.classList.toggle('hidden', !multi);
  next.classList.toggle('hidden', !multi);
  if (multi) {
    counter.textContent = `${index + 1} / ${photos.length}`;
  }
}

function step(delta) {
  if (photos.length <= 1) return;
  index = (index + delta + photos.length) % photos.length;
  renderLightbox();
}

export function openLightbox(urls = [], startIndex = 0) {
  if (!Array.isArray(urls) || !urls.length) return;
  photos = urls;
  index = Math.max(0, Math.min(startIndex, urls.length - 1));
  const el = ensureLightbox();
  renderLightbox();
  document.body.style.overflow = 'hidden';
  el.classList.add('open');
}

export function closeLightbox() {
  if (!lightboxEl) return;
  lightboxEl.classList.remove('open');
  document.body.style.overflow = '';
}
