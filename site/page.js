// Opens the install steps in a window (a plain dialog element) from the red "How to install:" link.
// Without script the link still jumps to the steps below the page.
(function () {
  var dlg = document.getElementById('install');
  var link = document.getElementById('how');
  if (!dlg || !link || typeof dlg.showModal !== 'function') return;
  link.addEventListener('click', function (e) { e.preventDefault(); dlg.showModal(); });
  dlg.addEventListener('click', function (e) {
    if (e.target === dlg || (e.target instanceof Element && e.target.closest('[data-close]'))) dlg.close();
  });
  dlg.addEventListener('close', function () { link.focus(); });
})();

// Screenshots open larger in a window (a plain dialog element). On a phone, and without script, the link opens the picture in a new tab.
(function () {
  var dlg = document.getElementById('zoom');
  var big = document.getElementById('zoom-img');
  if (!dlg || !big || typeof dlg.showModal !== 'function') return;
  var opener = null;
  Array.prototype.forEach.call(document.querySelectorAll('a[data-zoom]'), function (a) {
    a.addEventListener('click', function (e) {
      // On a phone the thumbnail is already as wide as the screen: the link opens the picture in a new tab, where it can be pinched larger.
      if (window.matchMedia('(max-width: 900px)').matches) return;
      var img = a.querySelector('img');
      e.preventDefault();
      opener = a;
      big.src = a.getAttribute('href') || '';
      big.alt = img ? img.alt : '';
      dlg.showModal();
    });
  });
  dlg.addEventListener('click', function (e) {
    if (e.target === dlg || e.target === big || (e.target instanceof Element && e.target.closest('[data-close]'))) dlg.close();
  });
  dlg.addEventListener('close', function () { big.removeAttribute('src'); if (opener) opener.focus(); });
})();
