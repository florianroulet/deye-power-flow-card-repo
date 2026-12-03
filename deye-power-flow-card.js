
/**
 * DEYE Power Flow Card
 * Version 1.3.1
 */

class DeyePowerFlowCard extends HTMLElement {
  setConfig(config) {
    this.config = config;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
    }
    this.render();
  }

  set hass(hass) {
    this._hass = hass;
    this.render();
  }

  getCardSize() {
    return 7;
  }

  render() {
    if (!this.config || !this._hass) return;

    const e = this.config.entities || {};
    const h = this._hass;

    const state = k => h.states[e[k]]?.state;

    const n = k => {
      const s = state(k);
      return s != null &&
        s !== '' &&
        Number.isFinite(Number(s))
        ? Number(s)
        : null;
    };

    const fmt = (v, d = 0) =>
      v == null
        ? '—'
        : v.toLocaleString('fr-FR', {
            maximumFractionDigits: d,
            minimumFractionDigits: d
          });

    const w = v =>
      v == null ? '—' : fmt(Math.abs(v)) + ' W';

    const kwh = k =>
      n(k) == null ? '—' : fmt(n(k), 1) + ' kWh';

    const esc = s =>
      String(s ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[c]));

    // =========================================================
    // STATUS
    // =========================================================

    const alarm = state('alarm');
    const fault = state('fault');
    const status = state('status');

    const bad =
      alarm === 'W04' ||
      status === 'alarm' ||
      (
        alarm != null &&
        !['OK', '0', 'none'].includes(alarm)
      );

    // =========================================================
    // POWER MEASUREMENTS
    // =========================================================

    // Grid connection point:
    // Positive = import from utility.
    // Negative = export to utility.
    const grid = n('grid');

    // Physical inverter GRID port (register 0x00A7).
    // Positive = power entering the inverter.
    // Negative = power leaving the inverter.
    const port = n('grid_port');

    const ct = n('ct');
    const inverter = n('inverter');
    const deyeLoad = n('load');

    // Positive = battery discharge.
    // Negative = battery charge.
    const bat = n('battery_power');

    const ac = n('solar_ac');
    const soc = n('soc');

    const tolerance = 30;

    // Reject significant negative consumption values.
    // Small negative values may result from rounding
    // or asynchronous sensor updates.
    const normalizeLoad = value => {
      if (value == null || !Number.isFinite(value)) {
        return null;
      }

      if (value < -tolerance) {
        return null;
      }

      return Math.max(0, value);
    };

    // =========================================================
    // HOUSE CONSUMPTION
    // =========================================================

    const rawNon =
      grid == null || port == null
        ? null
        : grid - port;

    const rawEssential =
      inverter == null || port == null
        ? null
        : inverter + port;

    const non = normalizeLoad(rawNon);
    const essential = normalizeLoad(rawEssential);

    const total =
      non == null || essential == null
        ? null
        : non + essential;

    const invalidLoad =
      (rawNon != null && rawNon < -tolerance) ||
      (rawEssential != null && rawEssential < -tolerance);

    // =========================================================
    // SUB-METERS
    // =========================================================

    const pc = n('pc');
    const clim = n('clim');
    const tesla = n('tesla');
    const it = n('it');

    const essentialMeasured =
      pc == null || clim == null
        ? null
        : pc + clim;

    const nonMeasured =
      tesla == null || it == null
        ? null
        : tesla + it;

    const essentialOther =
      essential == null || essentialMeasured == null
        ? null
        : normalizeLoad(essential - essentialMeasured);

    const nonOther =
      non == null || nonMeasured == null
        ? null
        : normalizeLoad(non - nonMeasured);

    const essentialMismatch =
      essential != null &&
      essentialMeasured != null &&
      essentialMeasured > essential + tolerance;

    const nonMismatch =
      non != null &&
      nonMeasured != null &&
      nonMeasured > non + tolerance;

    // =========================================================
    // CONSISTENCY CHECKS
    // =========================================================

    const meterBad = alarm === 'W04' || ct == null;

    const ctDifference =
      grid == null || ct == null
        ? null
        : Math.abs(grid - ct);

    const ctThreshold = Math.max(
      Number(this.config.ct_warning_threshold ?? 200),
      Math.abs(grid ?? 0) * 0.05
    );

    const ctMismatch =
      ctDifference != null &&
      ctDifference > ctThreshold;

    const loadDifference =
      total == null || deyeLoad == null
        ? null
        : Math.abs(total - deyeLoad);

    const loadThreshold = Math.max(
      Number(this.config.load_warning_threshold ?? 200),
      Math.abs(total ?? 0) * 0.05
    );

    const loadMismatch =
      loadDifference != null &&
      loadDifference > loadThreshold;

    // =========================================================
    // SOLAR
    // =========================================================

    const pv = ['pv1', 'pv2', 'pv3'].map(n);

    const showDC =
      this.config.show_dc === true ||
      (
        this.config.show_dc !== false &&
        pv.some(v => v != null && v > 0)
      );

    const dc = pv.every(v => v != null)
      ? pv.reduce((a, b) => a + b, 0)
      : null;

    // =========================================================
    // BATTERY
    // =========================================================

    const cap = Number(
      this.config.battery_capacity_kwh ?? 17.1008
    );

    const min = n('shutdown_soc') ?? 10;

    const validSoc =
      Number.isFinite(soc) &&
      soc >= 0 &&
      soc <= 100;

    const validCap =
      Number.isFinite(cap) &&
      cap > 0;

    const remaining =
      validSoc && validCap
        ? cap * Math.max(0, soc - min) / 100
        : null;

    const charging = bat != null && bat < -5;
    const discharging = bat != null && bat > 5;

    const target = charging ? 100 : min;

    const energy =
      !validSoc || !validCap
        ? null
        : charging
          ? cap * Math.max(0, 100 - soc) / 100
          : remaining;

    const minutes =
      validSoc &&
      validCap &&
      (charging || discharging) &&
      energy != null
        ? Math.ceil(
            energy * 60000 / Math.abs(bat)
          )
        : null;

    const duration = m => {
      const d = Math.floor(m / 1440);
      const hr = Math.floor(m % 1440 / 60);
      const mn = m % 60;

      return [
        d ? `${d} j` : null,
        hr ? `${hr} h` : null,
        `${mn} min`
      ].filter(Boolean).join(' ');
    };

    const eta =
      minutes != null && Number.isFinite(minutes)
        ? new Date(Date.now() + minutes * 60000)
        : null;

    const etaText =
      eta && !Number.isNaN(eta.getTime())
        ? new Intl.DateTimeFormat('fr-FR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: h.config?.time_zone || undefined
          }).format(eta)
        : null;

    const batteryDuration = etaText
      ? duration(minutes)
      : 'Autonomie non estimée';

    const batteryEta = etaText
      ? `${charging ? 'Chargée' : 'Déchargée'} à ${fmt(target)} % le ${etaText}`
      : bat == null
        ? 'Puissance indisponible'
        : !charging && !discharging
          ? 'Batterie au repos'
          : 'Données insuffisantes';

    // =========================================================
    // GRAPHIC HELPERS
    // =========================================================

    const C = {
      solar: '#e5a900',
      grid: '#3298e8',
      battery: '#56b96b',
      load: '#16b9c9',
      warning: '#f0a52b',
      neutral: 'var(--primary-text-color)'
    };

    const txt = (
      x, y, s, cls = '', color = 'currentColor'
    ) => `
      <text
        x="${x}"
        y="${y}"
        class="${cls}"
        fill="${color}"
        text-anchor="middle"
      >${esc(s)}</text>
    `;

    const panel = (
      x, y, width, height, color, key, body
    ) => `
      <g ${
        key && e[key]
          ? `data-entity="${esc(e[key])}" tabindex="0" role="button"`
          : ''
      }>
        <rect
          class="panel"
          x="${x}"
          y="${y}"
          width="${width}"
          height="${height}"
          rx="12"
          stroke="${color}"
        />
        ${body}
      </g>
    `;

    const flow = (
      path, value, color, reverse = false
    ) => `
      <path
        d="${path}"
        fill="none"
        stroke="${color}"
        stroke-width="2"
        opacity="${value == null ? .25 : .55}"
        ${value == null ? 'stroke-dasharray="5 5"' : ''}
      />
      ${
        value != null && Math.abs(value) > 5
          ? `
            <path
              d="${path}"
              fill="none"
              stroke="${color}"
              stroke-width="3"
              stroke-linecap="round"
              stroke-dasharray="3 15"
              class="flow ${reverse ? 'reverse' : ''}"
              style="animation-duration:${
                Math.max(
                  .35,
                  2.4 - Math.log10(Math.abs(value)) * .5
                )
              }s"
            />
          `
          : ''
      }
    `;

    const icon = (name, x, y, color) => {
      const paths = {
        solar:
          'M-24 -16 H24 L30 12 H-30 Z M-27 -2 H27 M-8 -16 L-10 12 M8 -16 L10 12 M0 12 V23 M-15 23 H15',

        grid:
          'M-10 -29 H10 L16 -19 H-16 Z M-17 -12 H17 L25 -2 H-25 Z M-9 -19 L-13 -2 L-23 29 H-15 L0 9 L15 29 H23 L13 -2 L9 -19 Z M-13 -2 L13 -2 M-10 4 L10 17 M10 4 L-10 17',

        house:
          'M-27 -3 L0 -25 L27 -3 M-20 -9 V24 H20 V-9 M-7 24 V7 H7 V24',

        inverter:
          'M-25 -29 H25 V29 H-25 Z M-17 -20 H17 V-8 H-17 Z M-13 12 Q-6 0 0 12 T13 12'
      };

      return `
        <g
          transform="translate(${x} ${y})"
          stroke="${color}"
          stroke-width="2.5"
          stroke-linejoin="round"
          stroke-linecap="round"
          fill="none"
        >
          <path d="${paths[name]}"/>
        </g>
      `;
    };

    const small = (x, y, key, label, color) =>
      panel(
        x, y, 104, 53, color, key,
        txt(x + 52, y + 18, label, 'small') +
        txt(x + 52, y + 40, w(n(key)), 'medium', color)
      );

    // =========================================================
    // SOLAR PANELS
    // =========================================================

    const solarX = 400;

    const solarPanel = panel(
      solarX - 130, 12, 260, 135,
      C.solar, 'solar_ac',

      icon('solar', solarX, 43, C.solar) +
      txt(solarX, 83, 'Solaire AC · GEN', 'label', C.solar) +
      txt(solarX, 111, w(ac), 'power', C.solar) +
      txt(
        solarX, 132,
        'Aujourd’hui : ' + kwh('solar_ac_day'),
        'small'
      )
    );

    const dcPanel = showDC
      ? panel(
          570, 12, 220, 135, C.solar, 'pv1',

          txt(680, 35, 'Solaire DC · MPPT', 'label', C.solar) +
          txt(680, 64, w(dc), 'power', C.solar) +
          txt(
            680, 88,
            pv.map((v, i) => `${i + 1}: ${w(v)}`).join('  ·  '),
            'tiny'
          ) +
          txt(
            680, 115,
            kwh('solar_dc_day') + ' aujourd’hui',
            'small'
          )
        )
      : '';

    // =========================================================
    // BATTERY GRAPHIC
    // =========================================================

    const batteryFill =
      soc == null
        ? 0
        : Math.min(100, Math.max(0, soc));

    const batteryGraphic = `
      <rect
        x="365" y="397"
        width="70" height="30"
        rx="4"
        fill="none"
        stroke="${C.battery}"
        stroke-width="2"
      />
      <rect
        x="435" y="406"
        width="5" height="12"
        fill="${C.battery}"
      />
      <rect
        x="369" y="401"
        width="${62 * batteryFill / 100}"
        height="22"
        rx="2"
        fill="${C.battery}"
      />
    `;

    // =========================================================
    // SVG LAYOUT
    // =========================================================

    const svg = `
      <svg
        viewBox="0 0 800 700"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Flux énergétiques DEYE"
      >

        ${flow(
          `M${solarX} 147 V165 H400 V190`,
          ac, C.solar, ac < 0
        )}

        ${showDC
          ? flow('M680 147 V175 H430 V190', dc, C.solar)
          : ''
        }

        ${flow(
          'M120 275 H310',
          port, C.grid, port < 0
        )}

        ${flow(
          'M120 275 V380',
          non, C.grid
        )}

        ${flow(
          'M490 275 H680 V380',
          essential, C.load
        )}

        ${flow(
          'M400 350 V380',
          bat, C.battery, bat > 0
        )}

        ${solarPanel}
        ${dcPanel}

        ${panel(
          10, 12, 220, 135, C.grid, 'grid',

          icon('grid', 120, 43, C.grid) +
          txt(120, 83, 'Réseau EDF', 'label', C.grid) +
          txt(120, 109, w(grid), 'power', C.grid) +
          txt(
            120, 123,
            grid == null
              ? 'Indisponible'
              : grid < -5
                ? 'Injection'
                : grid > 5
                  ? 'Importation'
                  : 'Équilibre',
            'tiny'
          ) +
          txt(
            120, 138,
            'Achat ' + kwh('grid_import') +
            ' · Vente ' + kwh('grid_export'),
            'tiny'
          )
        )}

        ${flow(
          'M120 147 V275',
          grid, C.grid, grid < 0
        )}

        <circle
          cx="120" cy="275" r="4"
          fill="${C.grid}"
        />

        ${txt(
          215, 251,
          'GRID · ' + w(port),
          'medium',
          C.grid
        )}

        ${txt(
          215, 267,
          port == null
            ? 'Indisponible'
            : port < -5
              ? 'Vers la maison'
              : port > 5
                ? 'Vers le DEYE'
                : 'Au repos',
          'tiny'
        )}

        ${panel(
          310, 190, 180, 160, C.neutral, 'status',

          icon('inverter', 400, 226, C.neutral) +
          txt(400, 274, 'DEYE 10 kW', 'label') +
          txt(
            400, 295,
            'AC ' + fmt(n('ac_temp'), 1) +
            '° · DC ' + fmt(n('dc_temp'), 1) + '°',
            'small'
          ) +
          txt(
            400, 315,
            'Onduleur : ' +
            (inverter == null ? '—' : fmt(inverter) + ' W'),
            'small'
          ) +
          txt(
            400, 335,
            bad
              ? '⚠ ' + (alarm || status)
              : fault && fault !== 'OK'
                ? 'Défaut ' + fault
                : status === 'normal'
                  ? '● Normal'
                  : status || 'État inconnu',
            'small',
            bad || (fault && fault !== 'OK')
              ? C.warning
              : C.battery
          )
        )}

        ${txt(
          585, 263,
          'LOAD · ' + w(essential),
          'small', C.load
        )}

        ${panel(
          570, 380, 220, 125, C.load, 'load',

          icon('house', 680, 407, C.load) +
          txt(680, 447, 'Maison secourue', 'label', C.load) +
          txt(
            680, 476,
            w(essential) + (essentialMismatch ? ' *' : ''),
            'power', C.load
          ) +
          txt(
            680, 495,
            'Port LOAD · calculé',
            'small'
          )
        )}

        ${small(
          570, 515, 'pc', 'PC Bureau', C.load
        )}

        ${small(
          686, 515, 'clim', 'Climatisation', C.load
        )}

        ${panel(
          570, 578, 220, 52, C.load, null,

          txt(680, 596, 'Autres consommateurs', 'tiny') +
          txt(
            680, 618,
            w(essentialOther),
            'medium', C.load
          )
        )}

        ${panel(
          10, 380, 220, 125, C.grid, 'grid_port',

          icon('house', 120, 407, C.grid) +

          txt(
            120, 447,
            'Maison non secourue',
            'label', C.grid
          ) +
          txt(
            120, 476,
            w(non) + (nonMismatch ? ' *' : ''),
            'power', C.grid
          ) +
          txt(
            120, 495,
            'Shelly − port GRID',
            'small'
          )
        )}

        ${small(
          10, 515, 'tesla', 'Tesla', C.grid
        )}

        ${small(
          126, 515, 'it', 'NAS / IT', C.grid
        )}

        ${panel(
          10, 578, 220, 52, C.grid, null,

          txt(120, 596, 'Autres consommateurs', 'tiny') +
          txt(
            120, 618,
            w(nonOther),
            'medium', C.grid
          )
        )}

        ${panel(
          270, 380, 260, 250, C.battery, 'soc',

          batteryGraphic +

          txt(
            400, 454,
            fmt(soc) + ' % | ' + fmt(min) + ' %',
            'power', C.battery
          ) +

          txt(
            400, 478,
            (
              bat == null
                ? 'Indisponible'
                : charging
                  ? 'En charge'
                  : discharging
                    ? 'En décharge'
                    : 'Au repos'
            ) + ' · ' + w(bat),
            'small'
          ) +

          txt(
            400, 500,
            fmt(n('battery_voltage'), 1) + ' V · ' +
            fmt(n('battery_temp'), 1) + ' °C',
            'small'
          ) +

          txt(
            400, 522,
            fmt(remaining, 2) +
            ' kWh jusqu’à ' + fmt(min) + ' %',
            'small'
          ) +

          txt(
            400, 553,
            batteryDuration,
            'medium', C.battery
          ) +

          txt(
            400, 575,
            batteryEta,
            'small', C.battery
          ) +

          txt(
            400, 613,
            '↓ ' + kwh('battery_charge') +
            ' · ↑ ' + kwh('battery_discharge'),
            'tiny'
          )
        )}

        ${txt(
          120, 650,
          'Compteurs EDF : DEYE',
          'tiny'
        )}

        ${txt(
          680, 650,
          'Total jour DEYE : ' + kwh('load_day'),
          'tiny'
        )}

        ${txt(
          400, 684,
          'Consommation totale : ' + w(total),
          'power'
        )}

      </svg>
    `;

    // =========================================================
    // WARNINGS
    // =========================================================

    const notices = [];

    if (port == null) {
      notices.push(
        'Port GRID physique indisponible. Vérifier le nouveau capteur inverter_grid_port_power.'
      );
    }

    if (grid == null) {
      notices.push(
        'Mesure réseau Shelly indisponible.'
      );
    }

    if (inverter == null) {
      notices.push(
        'Puissance onduleur indisponible.'
      );
    }

    if (meterBad) {
      notices.push(
        'Smart CT DEYE indisponible ou W04. Les calculs indépendants du CT restent actifs.'
      );
    }

    if (ctMismatch) {
      notices.push(
        'Écart instantané Shelly / CT DEYE : ' +
        w(ctDifference) +
        '. Possible désynchronisation des mesures.'
      );
    }

    if (loadMismatch) {
      notices.push(
        'Écart instantané avec la consommation totale DEYE : ' +
        w(loadDifference) +
        '. Vérifier la synchronisation et le mode de fonctionnement.'
      );
    }

    if (invalidLoad) {
      notices.push(
        'Consommation calculée négative : mesure incohérente ou mode de fonctionnement non validé.'
      );
    }

    if (essentialMismatch) {
      notices.push(
        'Les sous-compteurs LOAD dépassent la consommation secourue calculée.'
      );
    }

    if (nonMismatch) {
      notices.push(
        'Les sous-compteurs GRID dépassent la consommation non secourue calculée.'
      );
    }

    // =========================================================
    // RENDER
    // =========================================================

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
        }

        ha-card {
          padding: 14px;
          overflow: hidden;
        }

        h2 {
          font-size: 19px;
          text-align: center;
          margin: 0 0 8px;
          font-weight: 600;
        }

        svg {
          width: 100%;
          height: auto;
          display: block;
          color: var(--primary-text-color);
        }

        .panel {
          fill: var(--card-background-color, #202124);
          fill-opacity: .88;
          stroke-width: 1.2;
        }

        .label {
          font-size: 15px;
          font-weight: 600;
        }

        .power {
          font-size: 23px;
          font-weight: 650;
        }

        .medium {
          font-size: 18px;
          font-weight: 600;
        }

        .small {
          font-size: 12px;
        }

        .tiny {
          font-size: 10px;
        }

        .flow {
          animation: move linear infinite;
        }

        .reverse {
          animation-direction: reverse;
        }

        @keyframes move {
          to {
            stroke-dashoffset: -36;
          }
        }

        [data-entity] {
          cursor: pointer;
        }

        [data-entity]:focus .panel,
        [data-entity]:hover .panel {
          stroke-width: 2.5;
        }

        .notice {
          font-size: 12px;
          color: var(--secondary-text-color);
          margin: 4px 8px;
        }

        .warning {
          color: #e5a52b;
        }

        @media (prefers-reduced-motion: reduce) {
          .flow {
            animation: none;
          }
        }
      </style>

      <ha-card>
        <h2>
          ${esc(this.config.title || 'Installation solaire DEYE')}
        </h2>

        ${svg}

        ${notices.map(message => `
          <div class="notice warning">
            ⚠ ${esc(message)}
          </div>
        `).join('')}

        <div class="notice">
          Consommations instantanées calculées à partir
          du Shelly, du port GRID et de la puissance onduleur.
          Compteurs journaliers issus du DEYE.
          Autonomie batterie estimée à puissance constante,
          hors pertes.
        </div>
      </ha-card>
    `;

    // =========================================================
    // HOME ASSISTANT INTERACTIONS
    // =========================================================

    this.shadowRoot
      .querySelectorAll('[data-entity]')
      .forEach(el => {

        const open = () =>
          this.dispatchEvent(
            new CustomEvent('hass-more-info', {
              detail: {
                entityId: el.dataset.entity
              },
              bubbles: true,
              composed: true
            })
          );

        el.onclick = open;

        el.onkeydown = ev => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            open();
          }
        };
      });
  }
}

if (!customElements.get('deye-power-flow-card')) {
  customElements.define(
    'deye-power-flow-card',
    DeyePowerFlowCard
  );
}

window.customCards = window.customCards || [];

if (!window.customCards.some(
  card => card.type === 'deye-power-flow-card'
)) {
  window.customCards.push({
    type: 'deye-power-flow-card',
    name: 'DEYE Power Flow Card',
    description: 'Flux énergétiques GRID, LOAD, GEN et batterie'
  });
}

console.info(
  '%c DEYE POWER FLOW CARD %c v1.3.1 ',
  'color: white; background: #3298e8; font-weight: bold;',
  'color: white; background: #555;'
);

