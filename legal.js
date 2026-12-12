/* Fills the support email into the static Privacy, Terms and Support pages from config.js. */
(function () {
  var email = (window.NARA_CONFIG && window.NARA_CONFIG.SUPPORT_EMAIL) || '';
  document.querySelectorAll('[data-email]').forEach(function (el) {
    if (email) { var a = document.createElement('a'); a.href = 'mailto:' + email; a.textContent = email; el.replaceWith(a); }
    else el.textContent = 'our support email (coming soon)';
  });
})();
