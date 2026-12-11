/*
 * Plays the homepage hero's background video loop, but only when it's a
 * reasonable thing to do: not for visitors who've asked for reduced motion,
 * not on narrow (likely mobile/cellular) viewports, and not when the browser
 * reports a data-saver preference. Falls back silently to the existing
 * static photo (the video's own poster frame) otherwise -- nothing breaks
 * if this script doesn't run, or if playback is blocked.
 */
(function () {
  'use strict';

  function shouldPlay(video) {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      if (window.innerWidth < 768) return false;
      if (navigator.connection && navigator.connection.saveData) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  function init() {
    var video = document.getElementById('hero-video');
    if (!video || !shouldPlay(video)) return;

    video.addEventListener('playing', function () {
      video.classList.add('is-playing');
    });

    video.src = video.getAttribute('data-src');
    video.play().catch(function () {
      /* Autoplay blocked or load failed -- static poster stays visible. */
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
