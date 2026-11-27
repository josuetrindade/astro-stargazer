(function () {
  var metaEl = document.getElementById('sg-page-meta');
  var meta = {};
  if (metaEl && metaEl.textContent) {
    try {
      meta = JSON.parse(metaEl.textContent);
    } catch {}
  }

  var darkModeCfg = meta.darkMode || {};
  var navLinks = Array.isArray(meta.navLinks) ? meta.navLinks : [];
  var localesList = Array.isArray(meta.locales) ? meta.locales : [];
  var defaultLocale = meta.defaultLocale || (localesList[0] && localesList[0].code) || '';
  var isStaticBuild = Boolean(meta.isBuild);

  var _currentVp = 'full';
  var _currentZoom = 1;
  var _currentLocale = defaultLocale;
  var _forceReveal = false;
  var _diagDismissed = false;

  function pushUrlState(vp, zoom, variant, localeCode) {
    var url = new URL(location.href);
    url.searchParams.set('vp', String(vp));
    url.searchParams.set('zoom', String(zoom));
    if (variant !== undefined) {
      if (variant) url.searchParams.set('variant', variant);
      else url.searchParams.delete('variant');
    }
    var effectiveLocale = localeCode !== undefined ? localeCode : _currentLocale;
    if (localesList.length > 1 && effectiveLocale) {
      if (effectiveLocale !== defaultLocale) url.searchParams.set('lang', effectiveLocale);
      else url.searchParams.delete('lang');
    }
    history.replaceState(null, '', url.toString());
  }

  function readUrlState() {
    var params = new URLSearchParams(location.search);
    return {
      vp: params.get('vp'),
      zoom: params.get('zoom'),
      variant: params.get('variant'),
      lang: params.get('lang'),
    };
  }

  function sendToFrame(msg) {
    var frame = document.getElementById('sg-frame');
    if (frame && frame.contentWindow) {
      frame.contentWindow.postMessage(msg, window.location.origin);
    }
  }

  function applyTransform() {
    var frame = document.getElementById('sg-frame');
    var container = document.querySelector('.sg-iframe-container');
    if (!frame || !container) return;

    container.style.overflowX = 'hidden';
    var cw = container.clientWidth;
    var ch = container.clientHeight;
    var val = _currentVp;
    var zoom = _currentZoom;

    var zoomGroup = document.getElementById('sg-zoom-group');
    if (zoomGroup) {
      if (val !== 'full' && val <= 1024) {
        zoomGroup.classList.add('show');
      } else {
        zoomGroup.classList.remove('show');
      }
    }

    container.style.display = 'flex';

    if (val === 'full') {
      frame.style.width = '100%';
      frame.style.minWidth = '';
      frame.style.flexShrink = '';
      frame.style.height = '100%';
      frame.style.transform = '';
      frame.style.transformOrigin = '';
      return;
    }

    var baseScale = val > cw ? cw / val : 1;
    var effectiveScale = baseScale * zoom;

    frame.style.width = val + 'px';
    frame.style.minWidth = val + 'px';
    frame.style.flexShrink = '0';
    frame.style.height = Math.ceil(ch / effectiveScale) + 'px';
    frame.style.transform = 'scale(' + effectiveScale + ')';
    frame.style.transformOrigin = 'top center';
  }

  window.setViewport = function (val) {
    _currentVp = val;
    if (val === 'full' || val > 1024) {
      _currentZoom = 1;
      document.querySelectorAll('.sg-zoom-btn').forEach(function (b) {
        b.classList.remove('active');
      });
      var z100 = document.getElementById('sg-zoom-100');
      if (z100) z100.classList.add('active');
    }
    document.querySelectorAll('.sg-vp-btn').forEach(function (b) {
      b.classList.remove('active');
    });
    var btnId = val === 'full' ? 'sg-vp-full' : 'sg-vp-' + val;
    var btn = document.getElementById(btnId);
    if (btn) btn.classList.add('active');
    try { localStorage.setItem('sg-vp', String(val)); } catch {}
    pushUrlState(val, _currentZoom);
    applyTransform();
  };

  window.setZoom = function (zoom) {
    _currentZoom = zoom;
    document.querySelectorAll('.sg-zoom-btn').forEach(function (b) {
      b.classList.remove('active');
    });
    var zBtn = document.getElementById('sg-zoom-' + Math.round(zoom * 100));
    if (zBtn) zBtn.classList.add('active');
    try { localStorage.setItem('sg-zoom', String(zoom)); } catch {}
    pushUrlState(_currentVp, zoom);
    applyTransform();
  };

  window.setTheme = function (theme) {
    try { localStorage.setItem('sg-theme', theme); } catch {}
    document.documentElement.setAttribute('data-theme', theme);
    var dark = document.getElementById('sg-btn-dark');
    var light = document.getElementById('sg-btn-light');
    if (dark) dark.classList.toggle('active', theme === 'dark');
    if (light) light.classList.toggle('active', theme === 'light');
    sendToFrame({ sgTheme: theme });
  };

  window.setVariant = function (variantName) {
    var frame = document.getElementById('sg-frame');
    document.querySelectorAll('.sg-variant-tab').forEach(function (btn) {
      var val = btn.getAttribute('data-variant') || '';
      btn.classList.toggle('active', val === (variantName || ''));
    });
    pushUrlState(_currentVp, _currentZoom, variantName || '');
    if (!frame) return;

    sendToFrame({ sgVariant: variantName || '' });
  };

  window.setLocale = function (localeCode) {
    if (localesList.length <= 1) return;
    var valid = localesList.some(function (l) { return l.code === localeCode; });
    var nextLocale = valid ? localeCode : defaultLocale;
    if (!nextLocale) return;

    _currentLocale = nextLocale;
    _forceReveal = false;
    _diagDismissed = false;
    var revealBtnReset = document.getElementById('sg-reveal-btn');
    if (revealBtnReset) {
      revealBtnReset.classList.remove('active');
      revealBtnReset.setAttribute('hidden', '');
    }
    var bannerReset = document.getElementById('sg-diag-banner');
    if (bannerReset) bannerReset.setAttribute('hidden', '');

    document.querySelectorAll('.sg-locale-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-sg-locale') === nextLocale);
    });
    var sel = document.getElementById('sg-locale-select');
    if (sel && sel.value !== nextLocale) {
      sel.value = nextLocale;
    }
    try { localStorage.setItem('sg-locale', nextLocale); } catch {}
    pushUrlState(_currentVp, _currentZoom, undefined, nextLocale);

    var frame = document.getElementById('sg-frame');
    if (!frame) return;
    var kind = frame.getAttribute('data-frame-kind');
    var slug = frame.getAttribute('data-frame-slug');
    var bp = frame.getAttribute('data-base-prefix') || '';
    if (!kind || !slug) return;

    var nextBaseSrc =
      nextLocale !== defaultLocale
        ? bp + '/frame/locale/' + nextLocale + '/' + kind + '/' + slug
        : bp + '/frame/' + kind + '/' + slug;
    var curBaseSrc = frame.getAttribute('data-base-src') || '';
    if (nextBaseSrc !== curBaseSrc) {
      frame.setAttribute('data-base-src', nextBaseSrc);
      frame.src = nextBaseSrc;
    }
  };

  window.setForceReveal = function (active) {
    _forceReveal = Boolean(active);
    var revealBtn = document.getElementById('sg-reveal-btn');
    if (revealBtn) {
      revealBtn.classList.toggle('active', _forceReveal);
      if (_forceReveal) revealBtn.removeAttribute('hidden');
    }
    sendToFrame({ sgForceReveal: _forceReveal });
  };

  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin) return;
    if (!e.data || e.data.type !== 'sg-diagnostics') return;
    var empty = Boolean(e.data.empty);
    var hiddenCount = Number(e.data.hiddenCount || 0);
    var reasons = Array.isArray(e.data.reasons) ? e.data.reasons : [];

    var revealBtn = document.getElementById('sg-reveal-btn');
    if (revealBtn) {
      revealBtn.textContent = hiddenCount > 0 ? 'REVEAL (' + hiddenCount + ')' : 'REVEAL';
      if (empty || hiddenCount > 0 || _forceReveal) {
        revealBtn.removeAttribute('hidden');
      } else {
        revealBtn.setAttribute('hidden', '');
      }
    }

    var banner = document.getElementById('sg-diag-banner');
    var reasonsEl = document.getElementById('sg-diag-reasons');
    if (banner) {
      if (empty && !_diagDismissed) {
        if (reasonsEl) {
          reasonsEl.textContent =
            reasons.length > 0 ? reasons.join(' · ') : 'Component rendered no visible box at initial load.';
        }
        banner.removeAttribute('hidden');
      } else {
        banner.setAttribute('hidden', '');
      }
    }
  });

  function navigateComponent(dir) {
    if (!navLinks || navLinks.length === 0) return;
    var current = location.pathname.replace(/\/+$/, '') || '/';
    var idx = navLinks.findIndex(function (l) {
      return (l.replace(/\/+$/, '') || '/') === current;
    });
    var next = idx < 0 ? 0 : idx + dir;
    if (next < 0) next = navLinks.length - 1;
    if (next >= navLinks.length) next = 0;
    location.href = navLinks[next];
  }

  document.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    var zoomLevels = [1, 0.75, 0.5, 0.25];
    var zoomActive = _currentVp !== 'full' && _currentVp <= 1024;

    switch (e.key) {
      case 'f':
      case 'F':
        window.setViewport('full');
        break;
      case 'd':
      case 'D':
        if (document.getElementById('sg-btn-dark')) window.setTheme('dark');
        break;
      case 'l':
      case 'L':
        if (document.getElementById('sg-btn-light')) window.setTheme('light');
        break;
      case '1':
        window.setViewport(2560);
        break;
      case '2':
        window.setViewport(1440);
        break;
      case '3':
        window.setViewport(1024);
        break;
      case '4':
        window.setViewport(780);
        break;
      case '5':
        window.setViewport(390);
        break;
      case '+':
      case '=':
        if (zoomActive) {
          var zi = zoomLevels.indexOf(_currentZoom);
          if (zi > 0) window.setZoom(zoomLevels[zi - 1]);
        }
        break;
      case '-':
        if (zoomActive) {
          var zo = zoomLevels.indexOf(_currentZoom);
          if (zo < zoomLevels.length - 1) window.setZoom(zoomLevels[zo + 1]);
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        navigateComponent(-1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        navigateComponent(1);
        break;
      case 'r':
      case 'R':
        var f = document.getElementById('sg-frame');
        if (f && f.contentWindow) f.contentWindow.location.reload();
        break;
    }
  });

  window.addEventListener('resize', applyTransform);

  document.addEventListener('click', function (e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-sg-vp],[data-sg-zoom],[data-sg-theme],[data-variant],[data-sg-locale],[data-sg-reveal],#sg-diag-dismiss,.sg-cli-cmd') : null;
    if (!target) return;
    if (target.hasAttribute('data-sg-vp')) {
      var vpVal = target.getAttribute('data-sg-vp');
      window.setViewport(vpVal === 'full' ? 'full' : Number(vpVal));
    } else if (target.hasAttribute('data-sg-zoom')) {
      window.setZoom(Number(target.getAttribute('data-sg-zoom')));
    } else if (target.hasAttribute('data-sg-theme')) {
      window.setTheme(target.getAttribute('data-sg-theme'));
    } else if (target.hasAttribute('data-variant')) {
      window.setVariant(target.getAttribute('data-variant') || '');
    } else if (target.hasAttribute('data-sg-locale')) {
      window.setLocale(target.getAttribute('data-sg-locale') || '');
    } else if (target.hasAttribute('data-sg-reveal')) {
      window.setForceReveal(!_forceReveal);
    } else if (target.id === 'sg-diag-dismiss') {
      _diagDismissed = true;
      var diagBanner = document.getElementById('sg-diag-banner');
      if (diagBanner) diagBanner.setAttribute('hidden', '');
    } else if (target.classList && target.classList.contains('sg-cli-cmd')) {
      var cmdText = target.getAttribute('data-cmd') || '';
      if (cmdText && navigator.clipboard) {
        navigator.clipboard.writeText(cmdText).then(function () {
          var prevText = target.textContent;
          target.textContent = 'Copied: ' + cmdText;
          setTimeout(function () { target.textContent = prevText; }, 1400);
        }).catch(function () {});
      }
    }
  });

  var localeSelect = document.getElementById('sg-locale-select');
  if (localeSelect) {
    localeSelect.addEventListener('change', function () {
      window.setLocale(localeSelect.value);
    });
  }

  var urlState = readUrlState();
  var savedVp = urlState.vp || (function () { try { return localStorage.getItem('sg-vp'); } catch { return null; } })();
  var savedZoom = urlState.zoom || (function () { try { return localStorage.getItem('sg-zoom'); } catch { return null; } })();
  var savedTheme = (function () { try { return localStorage.getItem('sg-theme'); } catch { return null; } })();
  var savedLocale = urlState.lang || (function () { try { return localStorage.getItem('sg-locale'); } catch { return null; } })();
  var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

  var VALID_VPS = ['full', '2560', '1440', '1024', '780', '390'];
  if (savedVp && savedVp !== 'full' && !VALID_VPS.includes(savedVp)) savedVp = null;

  var themeToggle = document.querySelector('.sg-theme-group');
  if (themeToggle) {
    window.setTheme(savedTheme || (prefersDark ? 'dark' : 'light'));
  }

  var parsedZoom = parseFloat(savedZoom || '1');
  if (!isNaN(parsedZoom) && parsedZoom > 0 && parsedZoom <= 1) {
    _currentZoom = parsedZoom;
  }

  window.setViewport(savedVp && savedVp !== 'full' ? Number(savedVp) : 'full');
  if (_currentZoom !== 1) window.setZoom(_currentZoom);

  if (localesList.length > 1) {
    var initLocale = localesList.some(function (l) { return l.code === savedLocale; })
      ? savedLocale
      : defaultLocale;
    window.setLocale(initLocale);
  }

  var frame = document.getElementById('sg-frame');
  if (frame) {
    if (urlState.variant) {
      window.setVariant(urlState.variant);
    }
    frame.addEventListener('load', function () {
      var curTheme = (function () { try { return localStorage.getItem('sg-theme'); } catch { return null; } })() || 'dark';
      sendToFrame({ sgDarkModeConfig: darkModeCfg, sgTheme: curTheme });
      var curVariant = readUrlState().variant || '';
      sendToFrame({ sgVariant: curVariant });
    });
  }
})();
