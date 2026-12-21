(() => {
  'use strict';

  // Register Service Worker for full PWA installability & offline shell
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // Handle native PWA install prompt
  let deferredInstallPrompt = null;
  const installBtn = document.getElementById('installBtn');
  const installBtnSecondary = document.getElementById('installBtnSecondary');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn.hidden = false;
    installBtnSecondary.hidden = false;
  });

  async function triggerInstall() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.hidden = true;
    installBtnSecondary.hidden = true;
  }
  installBtn.addEventListener('click', triggerInstall);
  installBtnSecondary.addEventListener('click', triggerInstall);

  // Bottom tab navigation
  const navBtns = document.querySelectorAll('.nav-btn');
  const sections = {
    quran: document.getElementById('tab-quran'),
    info: document.getElementById('tab-info')
  };

  navBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      if (target !== 'quran') stopPlayback();
      navBtns.forEach((b) => b.classList.toggle('active', b === btn));
      Object.entries(sections).forEach(([key, el]) => {
        el.hidden = key !== target;
      });
    });
  });

  // --- QURAN DIRECTORY & READER ---
  const surahListEl = document.getElementById('surahList');
  const surahSearchEl = document.getElementById('surahSearch');
  const surahListView = document.getElementById('surah-list-view');
  const surahReaderView = document.getElementById('surah-reader-view');
  const readerTitle = document.getElementById('readerTitle');
  const ayahContainer = document.getElementById('ayahContainer');
  const backToSurahs = document.getElementById('backToSurahs');

  let allSurahs = [];
  const recitation = new Audio();
  const playbackControls = document.getElementById('readerPlayback');
  const playbackStatus = document.getElementById('readerPlaybackStatus');
  const pauseOrResumeBtn = document.getElementById('readerPlaybackToggle');
  const playbackStopBtn = document.getElementById('readerPlaybackStop');
  let playback = null;
  let readerLoad = null;
  let markedAyah = null;

  async function loadSurahs() {
    try {
      const res = await fetch('https://api.alquran.cloud/v1/surah');
      const json = await res.json();
      allSurahs = json.data || [];
      renderSurahs(allSurahs);
    } catch {
      surahListEl.textContent = 'Suren konnten offline nicht geladen werden. Bitte Internetverbindung prüfen.';
    }
  }

  function renderSurahs(list) {
    surahListEl.innerHTML = '';
    if (!list.length) {
      surahListEl.textContent = 'Keine passende Sure gefunden.';
      return;
    }
    const frag = document.createDocumentFragment();
    list.forEach((s) => {
      const btn = document.createElement('button');
      btn.className = 'surah-item';
      const revDe = s.revelationType === 'Meccan' ? 'Mekkanisch' : 'Medinensisch';
      btn.innerHTML = `
        <div class="surah-num">${s.number}</div>
        <div class="surah-meta">
          <div class="surah-title">${escapeHtml(s.englishName)}</div>
          <div class="surah-sub">${s.numberOfAyahs} Verse · ${revDe}</div>
        </div>
        <div class="surah-ar" lang="ar" dir="rtl">${escapeHtml(s.name)}</div>
      `;
      btn.addEventListener('click', () => openSurah(s));
      frag.appendChild(btn);
    });
    surahListEl.appendChild(frag);
  }

  surahSearchEl.addEventListener('input', () => {
    const q = surahSearchEl.value.trim().toLowerCase();
    if (!q) return renderSurahs(allSurahs);
    renderSurahs(
      allSurahs.filter((s) =>
        String(s.number) === q ||
        s.englishName.toLowerCase().includes(q) ||
        s.englishNameTranslation.toLowerCase().includes(q) ||
        s.name.includes(q)
      )
    );
  });

  backToSurahs.addEventListener('click', () => {
    readerLoad?.abort();
    readerLoad = null;
    stopPlayback();
    surahReaderView.hidden = true;
    surahListView.hidden = false;
  });

  pauseOrResumeBtn.addEventListener('click', () => {
    const active = playback;
    if (!active) return;
    if (!active.paused) {
      active.paused = true;
      active.audioAttempt++;
      active.message = 'Pausiert';
      if (active.mode === 'ar') {
        recitation.pause();
      } else {
        // Android browsers may not reliably resume speechSynthesis mid-sentence.
        // Resume the current Aya from its beginning rather than skip it.
        cancelSpeech(active);
      }
      showPlayback();
      return;
    }
    active.paused = false;
    active.message = '';
    if (active.loading) showPlayback();
    else playCurrent(active);
  });

  playbackStopBtn.addEventListener('click', () => stopPlayback());

  function cancelSpeech(active) {
    if (!active.utterance) return;
    active.utterance = null;
    window.speechSynthesis.cancel();
  }

  function detachRecitation() {
    recitation.onended = null;
    recitation.onerror = null;
    recitation.pause();
    if (recitation.hasAttribute('src')) {
      recitation.removeAttribute('src');
      recitation.load();
    }
  }

  function stopPlayback(message = '') {
    const previous = playback;
    playback = null;
    if (previous) {
      previous.pendingLoad?.abort();
      cancelSpeech(previous);
      detachRecitation();
    }
    showPlayback(message);
  }

  function showPlayback(message = '') {
    markedAyah?.removeAttribute('data-playing');
    const active = playback;
    const ayah = active?.verses[active.index];
    markedAyah = ayah?.card || null;
    markedAyah?.setAttribute('data-playing', '');
    playbackControls.hidden = !active && !message;
    pauseOrResumeBtn.hidden = !active;
    playbackStopBtn.hidden = !active;
    pauseOrResumeBtn.textContent = active?.paused ? 'Fortsetzen' : 'Pause';
    if (!active) {
      playbackStatus.textContent = message;
      return;
    }
    const mode = active.mode === 'ar' ? 'Arabisch' : 'Deutsch';
    const position = ayah ? `${active.surah.number}:${ayah.number}` : '';
    playbackStatus.textContent = [mode, position, active.message || (active.loading ? 'Nächste Sure wird geladen…' : '')]
      .filter(Boolean).join(' · ');
  }

  function startPlayback(surah, verses, index, mode) {
    stopPlayback();
    playback = { surah, verses, index, mode, paused: false, audioVerse: null, audioAttempt: 0, utterance: null };
    playCurrent(playback);
  }

  function playbackFailed(active, message) {
    if (playback !== active || active.paused) return;
    active.paused = true;
    active.message = message;
    cancelSpeech(active);
    if (active.mode === 'ar') {
      detachRecitation();
      active.audioVerse = null;
    }
    showPlayback();
  }

  function playCurrent(active) {
    if (playback !== active || active.paused) return;
    const ayah = active.verses[active.index];
    if (!ayah) return;
    showPlayback();
    if (active.mode === 'ar') {
      if (!ayah.audioUrl) {
        playbackFailed(active, 'Für diese Aya ist keine Rezitation verfügbar.');
        return;
      }
      if (active.audioVerse !== ayah) {
        detachRecitation();
        active.audioVerse = ayah;
        recitation.src = ayah.audioUrl;
        recitation.onended = () => {
          if (playback === active && active.audioVerse === ayah && recitation.ended && !active.paused) {
            void advancePlayback(active);
          }
        };
        recitation.onerror = () => {
          if (recitation.error && active.audioVerse === ayah) {
            playbackFailed(active, 'Rezitation konnte nicht geladen werden. Bitte Verbindung prüfen.');
          }
        };
      } else if (recitation.ended) {
        void advancePlayback(active);
        return;
      }
      const attempt = ++active.audioAttempt;
      recitation.play().catch((error) => {
        if (playback !== active || active.audioAttempt !== attempt || active.paused) return;
        if (error.name === 'NotAllowedError') {
          active.paused = true;
          active.message = 'Zum Weiterhören bitte auf Fortsetzen tippen.';
          showPlayback();
        } else {
          playbackFailed(active, 'Rezitation konnte nicht abgespielt werden. Bitte Verbindung prüfen.');
        }
      });
    } else {
      if (!('speechSynthesis' in window) || !ayah.deText) {
        playbackFailed(active, 'Deutsche Sprachausgabe für diese Aya ist nicht verfügbar.');
        return;
      }
      const utterance = new SpeechSynthesisUtterance(ayah.deText);
      utterance.lang = 'de-DE';
      active.utterance = utterance;
      utterance.onend = () => {
        if (playback === active && active.utterance === utterance && !active.paused) {
          active.utterance = null;
          void advancePlayback(active);
        }
      };
      utterance.onerror = () => {
        if (active.utterance === utterance) playbackFailed(active, 'Deutsche Sprachausgabe fehlgeschlagen.');
      };
      window.speechSynthesis.speak(utterance);
    }
  }

  async function advancePlayback(active) {
    if (playback !== active || active.paused || active.loading) return;
    if (active.index + 1 < active.verses.length) {
      active.index++;
      playCurrent(active);
      return;
    }
    const nextNumber = active.surah.number + 1;
    if (nextNumber > 114) {
      stopPlayback('Die Wiedergabe ist am Ende des Korans angekommen.');
      return;
    }
    const nextSurah = allSurahs.find((surah) => surah.number === nextNumber);
    if (!nextSurah) {
      stopPlayback('Die nächste Sure konnte nicht gefunden werden.');
      return;
    }
    const pendingLoad = new AbortController();
    active.pendingLoad = pendingLoad;
    active.loading = true;
    showPlayback();
    try {
      const verses = await loadSurahVerses(nextSurah, pendingLoad.signal);
      if (playback !== active) return;
      active.surah = nextSurah;
      active.verses = verses;
      active.index = 0;
      renderReader(nextSurah, verses);
    } catch (error) {
      if (playback === active && error.name !== 'AbortError') {
        stopPlayback('Nächste Sure konnte nicht geladen werden. Bitte Verbindung prüfen.');
      }
      return;
    } finally {
      active.loading = false;
      active.pendingLoad = null;
    }
    if (active.paused) showPlayback();
    else playCurrent(active);
  }

  async function loadSurahVerses(surah, signal) {
    const res = await fetch(
      `https://api.alquran.cloud/v1/surah/${surah.number}/editions/quran-uthmani,de.bubenheim,ar.alafasy`,
      { signal }
    );
    if (!res.ok) throw new Error('Surah request failed');
    const json = await res.json();
    const [arEd, deEd, audioEd] = json.data || [];
    const arabic = arEd?.ayahs || [];
    if (arabic.length !== surah.numberOfAyahs || !arabic.length ||
        arabic.some((ayah, index) => ayah.numberInSurah !== index + 1)) {
      throw new Error('Incomplete or out-of-order Surah');
    }
    const german = new Map(deEd?.ayahs?.map((ayah) => [ayah.numberInSurah, ayah.text]));
    const audio = new Map(audioEd?.ayahs?.map((ayah) => [ayah.numberInSurah, ayah.audio]));
    return arabic.map((ayah) => ({
      number: ayah.numberInSurah,
      arText: ayah.text,
      deText: german.get(ayah.numberInSurah) || '',
      audioUrl: audio.get(ayah.numberInSurah) || ''
    }));
  }

  function renderReader(surah, verses) {
    readerTitle.textContent = `${surah.number}. ${surah.englishName}`;
    const frag = document.createDocumentFragment();
    verses.forEach((ayah, index) => {
      const card = document.createElement('article');
      ayah.card = card;
      card.className = 'ayah-card';
      card.innerHTML = `
        <span class="pill">Vers ${surah.number}:${ayah.number}</span>
        <div class="ayah-ar" lang="ar" dir="rtl">${escapeHtml(ayah.arText)}</div>
        <p class="ayah-de">${escapeHtml(ayah.deText)}</p>
        <div class="input-row">
          <button class="btn play-ar" type="button">Arabisch anhören</button>
          <button class="btn btn-gold play-de" type="button">Deutsch vorlesen</button>
        </div>
      `;
      card.querySelector('.play-ar').addEventListener('click', () => startPlayback(surah, verses, index, 'ar'));
      card.querySelector('.play-de').addEventListener('click', () => startPlayback(surah, verses, index, 'de'));
      frag.appendChild(card);
    });
    ayahContainer.replaceChildren(frag);
  }

  async function openSurah(surah) {
    stopPlayback();
    readerLoad?.abort();
    const pendingLoad = new AbortController();
    readerLoad = pendingLoad;
    surahListView.hidden = true;
    surahReaderView.hidden = false;
    readerTitle.textContent = `${surah.number}. ${surah.englishName}`;
    ayahContainer.innerHTML = '<div class="card muted">Lade Arabisch, Deutsch &amp; Audio…</div>';
    try {
      const verses = await loadSurahVerses(surah, pendingLoad.signal);
      if (readerLoad === pendingLoad) renderReader(surah, verses);
    } catch (error) {
      if (readerLoad === pendingLoad && error.name !== 'AbortError') {
        ayahContainer.innerHTML = '<div class="card muted">Sure konnte nicht geladen werden. Bitte Verbindung prüfen.</div>';
      }
    } finally {
      if (readerLoad === pendingLoad) readerLoad = null;
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  // Remove only the location saved by the retired location features.
  try { localStorage.removeItem('nur_location'); } catch {}
  loadSurahs();
})();
