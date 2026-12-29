/**
 * @file ui/settings-modal.js
 * @description Modal `Settings` pesquisável (atalho `,`), inspirado na
 * organização enxuta e progressive disclosure do RouteDoodle:
 * - filtro em tempo real que auto-expande `<details>` com matches
 * - descrições dinâmicas para sliders
 * - 6 color pickers com reset individual
 * - confirmação em 2 cliques para Reset settings (sem apagar a rota)
 */

import {
  CORES_PADRAO,
  atualizarSettings,
  descreverFollowLines,
  getSettings,
  inscreverSettings,
  resetarSettings,
} from '../core/settings.js';
import { t } from '../core/i18n.js';
import { ehCampoEditavel } from '../core/utils.js';

let inicializado = false;
let detalhesAbertosAntesDaBusca = null;

function sincronizarInputs(modal, s) {
  const setChecked = (id, val) => {
    const el = modal.querySelector(`#${id}`);
    if (el) el.checked = Boolean(val);
  };
  const setVal = (id, val) => {
    const el = modal.querySelector(`#${id}`);
    if (el) el.value = String(val);
  };

  setVal('set-follow-lines', s.followLines);
  const descFollow = modal.querySelector('#set-follow-desc');
  if (descFollow) descFollow.textContent = descreverFollowLines(s.followLines);
  const rotuloFollow = modal.querySelector('#set-follow-label');
  if (rotuloFollow) {
    rotuloFollow.textContent = t(`follow.level${s.followLines}`);
  }
  setVal('set-language', s.language);

  const radioUnidade = modal.querySelector(`input[name="set-units"][value="${s.units}"]`);
  if (radioUnidade) radioUnidade.checked = true;

  const radioWording = modal.querySelector(
    `input[name="set-wording"][value="${s.directionsWording}"]`,
  );
  if (radioWording) radioWording.checked = true;

  const multVel = s.units === 'mi' ? 0.621371 : 1;
  setVal('set-cruising-speed', (s.cruisingSpeedKmh * multVel).toFixed(1));
  const unitVel = modal.querySelector('#set-speed-unit');
  if (unitVel) unitVel.textContent = s.units === 'mi' ? 'mph' : 'km/h';

  setVal('set-walking-pace', (s.walkingPaceMinKm / multVel).toFixed(1));
  const unitPace = modal.querySelector('#set-pace-unit');
  if (unitPace) unitPace.textContent = s.units === 'mi' ? 'min/mi' : 'min/km';

  setChecked('set-mark-revisits', s.markRevisits);
  setChecked('set-route-arrows', s.routeArrows);
  setChecked('set-overlap-orange', s.showOverlapOrange);
  setChecked('set-scale-bar', s.scaleBar);
  setChecked('set-coord-display', s.coordDisplay);
  setChecked('set-spots-auto-open', s.spotsAutoOpen);
  setChecked('set-spots-auto-update', s.spotsAutoUpdate);

  for (const k of Object.keys(s.statsVisible)) {
    setChecked(`set-stat-${k}`, s.statsVisible[k]);
  }
  for (const k of Object.keys(CORES_PADRAO)) {
    const val = s.colors[k] || CORES_PADRAO[k] || '#000000';
    setVal(`set-color-${k}`, val);
  }
  setChecked('set-image-tint-enabled', Boolean(s.colors.image));
}

function filtrarConfiguracoes(modal, termoBruto) {
  const termo = termoBruto.trim().toLowerCase();
  const rows = modal.querySelectorAll('.settings-row, .settings-group-heading');
  const detailsList = Array.from(modal.querySelectorAll('details.settings-advanced'));
  const vazio = modal.querySelector('#settings-search-empty');

  if (!termo) {
    for (const el of rows) el.classList.remove('settings-miss');
    if (detalhesAbertosAntesDaBusca) {
      for (const d of detailsList) d.open = detalhesAbertosAntesDaBusca.has(d);
      detalhesAbertosAntesDaBusca = null;
    }
    if (vazio) vazio.hidden = true;
    return;
  }

  if (!detalhesAbertosAntesDaBusca) {
    detalhesAbertosAntesDaBusca = new Set(detailsList.filter((d) => d.open));
  }
  for (const d of detailsList) d.open = true;

  let visiveis = 0;
  for (const row of modal.querySelectorAll('.settings-row')) {
    const texto = row.textContent?.toLowerCase() ?? '';
    const match = texto.includes(termo);
    row.classList.toggle('settings-miss', !match);
    if (match) visiveis += 1;
  }

  for (const heading of modal.querySelectorAll('.settings-group-heading')) {
    let cur = heading.nextElementSibling;
    let temMatch = false;
    while (cur && !cur.classList.contains('settings-group-heading')) {
      if (
        (cur.classList.contains('settings-row') && !cur.classList.contains('settings-miss')) ||
        (cur.tagName === 'DETAILS' &&
          cur.querySelector('.settings-row:not(.settings-miss)') !== null)
      ) {
        temMatch = true;
        break;
      }
      cur = cur.nextElementSibling;
    }
    heading.classList.toggle('settings-miss', !temMatch);
  }

  if (vazio) vazio.hidden = visiveis > 0;
}

/**
 * Inicializa o modal `#modal-settings` e seu atalho `,`.
 * @param {{aoAplicarFollow?:(nivel:number)=>void}} [handlers]
 */
export function inicializarSettingsModal({ aoAplicarFollow } = {}) {
  const modal = document.getElementById('modal-settings');
  if (!modal || inicializado) return;
  inicializado = true;

  const btnAbrir = document.getElementById('btn-abrir-settings');
  const btnFechar = document.getElementById('btn-fechar-settings');
  const inputBusca = document.getElementById('input-search-settings');
  const btnReset = document.getElementById('btn-settings-reset');
  const resetConfirmBox = document.getElementById('settings-reset-confirm');
  const btnResetCancel = document.getElementById('btn-settings-reset-cancel');
  const btnResetDo = document.getElementById('btn-settings-reset-confirm');

  const abrir = () => {
    sincronizarInputs(modal, getSettings());
    modal.hidden = false;
    if (inputBusca) {
      inputBusca.value = '';
      filtrarConfiguracoes(modal, '');
      inputBusca.focus();
    }
    if (resetConfirmBox) resetConfirmBox.hidden = true;
  };

  const fechar = () => {
    modal.hidden = true;
    if (resetConfirmBox) resetConfirmBox.hidden = true;
  };

  btnAbrir?.addEventListener('click', abrir);
  btnFechar?.addEventListener('click', fechar);
  modal.addEventListener('click', (evento) => {
    if (evento.target === modal) fechar();
  });

  inputBusca?.addEventListener('input', () => {
    filtrarConfiguracoes(modal, inputBusca.value);
  });

  modal.querySelector('#set-language')?.addEventListener('change', (evento) => {
    atualizarSettings({ language: evento.target.value });
  });

  modal.querySelector('#set-follow-lines')?.addEventListener('input', (evento) => {
    const val = Number(evento.target.value);
    atualizarSettings({ followLines: val });
    aoAplicarFollow?.(val);
  });

  modal.querySelectorAll('input[name="set-units"]').forEach((r) => {
    r.addEventListener('change', () => {
      if (r.checked) atualizarSettings({ units: r.value });
    });
  });

  modal.querySelectorAll('input[name="set-wording"]').forEach((r) => {
    r.addEventListener('change', () => {
      if (r.checked) atualizarSettings({ directionsWording: r.value });
    });
  });

  modal.querySelector('#set-cruising-speed')?.addEventListener('change', (evento) => {
    const s = getSettings();
    const multVel = s.units === 'mi' ? 0.621371 : 1;
    const raw = Number(evento.target.value);
    if (Number.isFinite(raw)) atualizarSettings({ cruisingSpeedKmh: raw / multVel });
  });

  modal.querySelector('#set-walking-pace')?.addEventListener('change', (evento) => {
    const s = getSettings();
    const multVel = s.units === 'mi' ? 0.621371 : 1;
    const raw = Number(evento.target.value);
    if (Number.isFinite(raw)) atualizarSettings({ walkingPaceMinKm: raw * multVel });
  });

  const bindBool = (id, key) => {
    modal.querySelector(`#${id}`)?.addEventListener('change', (evento) => {
      atualizarSettings({ [key]: Boolean(evento.target.checked) });
    });
  };
  bindBool('set-mark-revisits', 'markRevisits');
  bindBool('set-route-arrows', 'routeArrows');
  bindBool('set-overlap-orange', 'showOverlapOrange');
  bindBool('set-scale-bar', 'scaleBar');
  bindBool('set-coord-display', 'coordDisplay');
  bindBool('set-spots-auto-open', 'spotsAutoOpen');
  bindBool('set-spots-auto-update', 'spotsAutoUpdate');

  for (const k of Object.keys(getSettings().statsVisible)) {
    modal.querySelector(`#set-stat-${k}`)?.addEventListener('change', (evento) => {
      atualizarSettings({ statsVisible: { [k]: Boolean(evento.target.checked) } });
    });
  }

  for (const k of Object.keys(CORES_PADRAO)) {
    modal.querySelector(`#set-color-${k}`)?.addEventListener('input', (evento) => {
      if (k === 'image') {
        const chk = modal.querySelector('#set-image-tint-enabled');
        if (chk) chk.checked = true;
      }
      atualizarSettings({ colors: { [k]: evento.target.value } });
    });
    modal.querySelector(`[data-reset-color="${k}"]`)?.addEventListener('click', () => {
      atualizarSettings({ colors: { [k]: k === 'image' ? '' : CORES_PADRAO[k] } });
    });
  }
  modal.querySelector('#set-image-tint-enabled')?.addEventListener('change', (evento) => {
    const picker = modal.querySelector('#set-color-image');
    atualizarSettings({
      colors: { image: evento.target.checked ? picker?.value || '#000000' : '' },
    });
  });

  btnReset?.addEventListener('click', () => {
    if (resetConfirmBox) resetConfirmBox.hidden = false;
    btnResetCancel?.focus();
  });
  btnResetCancel?.addEventListener('click', () => {
    if (resetConfirmBox) resetConfirmBox.hidden = true;
  });
  btnResetDo?.addEventListener('click', () => {
    resetarSettings();
    if (resetConfirmBox) resetConfirmBox.hidden = true;
  });

  inscreverSettings((novo) => {
    if (!modal.hidden) sincronizarInputs(modal, novo);
  });

  window.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && !modal.hidden) {
      fechar();
      return;
    }
    if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
    if (ehCampoEditavel(evento.target)) return;
    if (evento.key === ',') {
      evento.preventDefault();
      if (modal.hidden) abrir();
      else fechar();
    }
  });
}
