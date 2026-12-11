
/**
 * DEYE Power Flow Card
 * Version 1.7.0
 */

class DeyePowerFlowCard extends HTMLElement {
  setConfig(config) {
    this.config = config;
    this._batteryHistory = null;
    this._batteryHistoryGeneration = (this._batteryHistoryGeneration ?? 0) + 1;
    this._batteryHistoryPending = false;
    this._batteryHistoryLastAttempt = 0;
    this._measurementCache = new Map();
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
    }
    this.render();
  }

  set hass(hass) {
    // Always retain the latest Home Assistant state.
    this._hass = hass;

    const configuredInterval = Number(
      this.config?.refresh_interval ?? 5
    );

    const interval = Number.isFinite(configuredInterval)
      ? Math.max(0, configuredInterval) * 1000
      : 5000;

    if (!this.isConnected || !this.config) {
      return;
    }

    const now = Date.now();
    const elapsed = now - (this._lastRefresh ?? 0);

    if (interval === 0 || elapsed >= interval) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
      this._lastRefresh = now;
      this.render();
      return;
    }

    // Schedule at most one pending refresh.
    if (this._refreshTimer == null) {
      this._refreshTimer = setTimeout(() => {
        this._refreshTimer = null;

        if (!this.isConnected) {
          return;
        }

        this._lastRefresh = Date.now();
        this.render();
      }, interval - elapsed);
    }
  }

  connectedCallback() {
    this._lastRefresh = Date.now();
    this.render();
  }

  disconnectedCallback() {
    clearTimeout(this._refreshTimer);
    this._refreshTimer = null;
    this._lastRefresh = 0;
    clearTimeout(this._batteryHistoryTimer);
    this._batteryHistoryGeneration = (this._batteryHistoryGeneration ?? 0) + 1;
    this._batteryHistoryPending = false;
    this._batteryHistoryLastAttempt = 0;
  }


  _batteryAutonomyOptions() {
    const cfg = this.config?.battery_autonomy || {};
    const periods = Array.isArray(cfg.periods) ? cfg.periods : [10, 30, 60];
    const refresh = Number(cfg.refresh_interval ?? 60);
    return {
      periods: [...new Set(periods.map(Number).filter(p => [10, 30, 60].includes(p)))].sort((a,b) => a-b),
      refresh: Number.isFinite(refresh) ? Math.max(15, refresh) * 1000 : 60000,
      showInstant: cfg.show_instant !== false,
      showPower: cfg.show_average_power === true
    };
  }

  _refreshBatteryHistory() {
    const entity = this.config?.entities?.battery_power;
    const options = this._batteryAutonomyOptions();
    if (!this.isConnected || !entity || !options.periods.length || !this._hass?.callWS || this._batteryHistoryPending) return;
    const end = Date.now();
    if (end - (this._batteryHistoryLastAttempt ?? 0) < options.refresh) return;
    this._batteryHistoryLastAttempt = end;
    this._batteryHistoryPending = true;
    const generation = this._batteryHistoryGeneration;
    const start = end - Math.max(...options.periods) * 60000;
    Promise.resolve().then(() => this._hass.callWS({
      type: 'history/history_during_period',
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      entity_ids: [entity],
      include_start_time_state: true,
      minimal_response: true,
      no_attributes: true
    })).then(result => {
      if (generation !== this._batteryHistoryGeneration) return;
      const rows = result?.[entity];
      if (!Array.isArray(rows)) throw new Error('Invalid battery history');
      this._batteryHistory = { end, averages: Object.fromEntries(options.periods.map(p => [p, this._averageBatteryPower(rows, end - p * 60000, end)])) };
    }).catch(error => {
      if (generation !== this._batteryHistoryGeneration) return;
      this._batteryHistory = null;
      console.warn('[DEYE Power Flow Card] Battery history:', error);
    }).finally(() => {
      if (generation !== this._batteryHistoryGeneration) return;
      this._batteryHistoryPending = false;
      if (this.isConnected) this.render();
    });
    clearTimeout(this._batteryHistoryTimer);
    this._batteryHistoryTimer = setTimeout(() => this._refreshBatteryHistory(), options.refresh);
  }

  _averageBatteryPower(rows, start, end) {
    const points = rows.map(row => {
      const raw = row.lu ?? row.last_updated ?? row.last_changed;
      const time = typeof raw === 'number' ? raw * 1000 : Date.parse(raw);
      const state = row.s ?? row.state;
      const power = state != null && String(state).trim() !== '' && Number.isFinite(Number(state)) ? Number(state) : null;
      return { time, power };
    }).filter(p => Number.isFinite(p.time)).sort((a,b) => a.time-b.time);
    let cursor = start, power = null, energy = 0, covered = 0;
    for (const point of points) {
      if (point.time <= start) { power = point.power; continue; }
      if (point.time >= end) break;
      const dt = point.time - cursor;
      if (power != null) { energy += power * dt; covered += dt; }
      cursor = point.time;
      power = point.power;
    }
    if (power != null) { energy += power * (end-cursor); covered += end-cursor; }
    return covered === end-start && covered > 0 ? energy / covered : null;
  }

  // ==========================================================
  // ENERGY DASHBOARD INTEGRATION
  // ==========================================================

  _refreshEnergyPreferences() {
    if (!this.isConnected || !this._hass?.callWS) {
      return;
    }

    if (this._energyPrefsPending) {
      return;
    }

    const now = Date.now();

    // Refresh preferences every five minutes.
    // Retry failed requests after thirty seconds.
    const interval = this._energyPrefsError ? 30000 : 300000;

    if (
      this._energyPrefsLastAttempt &&
      now - this._energyPrefsLastAttempt < interval
    ) {
      return;
    }

    this._energyPrefsLastAttempt = now;
    this._energyPrefsPending = true;

    Promise.resolve()
      .then(() => this._hass.callWS({
        type: 'energy/get_prefs'
      }))
      .then(prefs => {
        if (!Array.isArray(prefs?.device_consumption)) {
          throw new Error('Invalid energy preferences');
        }

        this._energyDevices = prefs.device_consumption;
        this._energyPrefsError = null;
      })
      .catch(error => {
        this._energyPrefsError = error;

        console.warn(
          '[DEYE Power Flow Card] Energy preferences:',
          error
        );
      })
      .finally(() => {
        this._energyPrefsPending = false;

        if (this.isConnected) {
          this.render();
        }
      });
  }

  _energyConsumerColor(index) {
    // Native Home Assistant categorical palette.
    const fallback = [
      '#4269d0', '#f4bd4a', '#ff725c', '#6cc5b0',
      '#a463f2', '#ff8ab7', '#9c6b4e', '#97bbf5',
      '#01ab63', '#094bad', '#c99000', '#d84f3e',
      '#49a28f', '#048732', '#d96895', '#8043ce',
      '#7599d1', '#7a4c31', '#6989f4', '#ffd444',
      '#ff957c', '#8fe9d3', '#62cc71', '#ffadda',
      '#c884ff', '#badeff', '#bf8b6d', '#927acc',
      '#97ee3f', '#bf3947'
    ];

    const nativeIndex = (index % 54) + 1;
    const fallbackColor = fallback[index % fallback.length];

    return (
      `var(--graph-color-${index + 1}, ` +
      `var(--color-${nativeIndex}, ${fallbackColor}))`
    );
  }

  _safeConsumerColor(value, fallback) {
    if (
      typeof value === 'string' &&
      !/[;{}<>]/.test(value) &&
      CSS.supports('color', value)
    ) {
      return value;
    }

    return fallback;
  }

  _consumerEntries(entries) {
    if (!Array.isArray(entries)) {
      return [];
    }

    return entries
      .map(item =>
        typeof item === 'string'
          ? { entity: item }
          : item
      )
      .filter(item =>
        item &&
        typeof item.entity === 'string' &&
        item.entity.length > 0
      );
  }

  _buildConsumers() {
    const groups = this.config.consumers || {};
    const entities = this.config.entities || {};
    const states = this._hass.states;
    const overrides = groups.overrides || {};

    const autoNon = !Array.isArray(groups.non_essential);

    const essentialEntries = Array.isArray(groups.essential)
      ? this._consumerEntries(groups.essential)
      : ['pc', 'clim']
          .filter(key => entities[key])
          .map(key => ({ entity: entities[key] }));

    const essentialIds = new Set(
      essentialEntries.map(item => item.entity)
    );

    const excludedIds = new Set(
      this._consumerEntries(groups.exclude)
        .map(item => item.entity)
    );

    const nativeDevices = this._energyDevices || [];

    // Preserve native indexes before filtering or sorting.
    const nativeEntries = nativeDevices.map((device, index) => ({
      entity: device.stat_rate,
      name: device.name,
      energyStat: device.stat_consumption,
      parentStat: device.included_in_stat,
      colorIndex: index
    }));

    const nativeByEntity = new Map(
      nativeEntries
        .filter(item => item.entity)
        .map(item => [item.entity, item])
    );

    const nativeByStat = new Map(
      nativeEntries
        .filter(item => item.energyStat)
        .map(item => [item.energyStat, item])
    );

    const missingPowerCount = nativeEntries.filter(
      item =>
        !item.entity &&
        !excludedIds.has(item.energyStat)
    ).length;

    const nonEntries = autoNon
      ? nativeEntries.filter(item =>
          item.entity &&
          !essentialIds.has(item.entity) &&
          !excludedIds.has(item.entity)
        )
      : this._consumerEntries(groups.non_essential);

    const seen = new Set();
    const consumers = [];

    const readPower = entityId => {
      const entity = states[entityId];
      const raw = entity?.state;
      const unit = entity?.attributes?.unit_of_measurement;

      if (
        raw == null ||
        String(raw).trim() === '' ||
        !Number.isFinite(Number(raw))
      ) {
        return null;
      }

      let power = Number(raw);

      switch (unit) {
        case 'W':
          break;
        case 'kW':
          power *= 1000;
          break;
        case 'mW':
          power /= 1000;
          break;
        case 'MW':
          power *= 1000000;
          break;
        default:
          return null;
      }

      return power >= 0 ? power : null;
    };

    const stableColorIndex = entityId => {
      let hash = 0;

      for (const char of entityId) {
        hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
      }

      return hash % 54;
    };

    const addConsumer = (entry, group) => {
      if (
        !entry.entity ||
        seen.has(entry.entity) ||
        excludedIds.has(entry.entity)
      ) {
        return;
      }

      seen.add(entry.entity);

      const native = nativeByEntity.get(entry.entity) || {};
      const override = overrides[entry.entity] || {};
      const entity = states[entry.entity];

      const colorIndex =
        native.colorIndex ?? stableColorIndex(entry.entity);

      const color = this._safeConsumerColor(
        override.color ?? entry.color,
        this._energyConsumerColor(colorIndex)
      );

      const rawPower = readPower(entry.entity);

      consumers.push({
        entity: entry.entity,
        group,

        name:
          override.name ||
          entry.name ||
          native.name ||
          entity?.attributes?.friendly_name ||
          entry.entity,

        icon:
          override.icon ||
          entry.icon ||
          entity?.attributes?.icon ||
          'mdi:flash',

        energyStat: native.energyStat,
        parentStat: native.parentStat,
        colorIndex,
        color,
        rawPower,
        power: rawPower,

        measurementIssue: rawPower == null
          ? (
              !entity
                ? 'Entité introuvable'
                : 'État : ' + entity.state +
                  ' ; unité : ' +
                  (entity.attributes?.unit_of_measurement ?? '—')
            )
          : null,

        transientIssue: false,
        children: []
      });
    };

    // Essential has priority over non-essential.
    essentialEntries.forEach(item =>
      addConsumer(item, 'essential')
    );

    nonEntries.forEach(item =>
      addConsumer(item, 'non_essential')
    );

    const byEntity = new Map(
      consumers.map(item => [item.entity, item])
    );

    const hierarchyWarnings = new Set();

    // Find the nearest displayed ancestor.
    // This also handles intermediate excluded counters.
    for (const child of consumers) {
      let parentStat = child.parentStat;
      const visited = new Set([child.energyStat]);

      while (parentStat) {
        if (visited.has(parentStat)) {
          hierarchyWarnings.add(
            'Relation circulaire entre compteurs Énergie.'
          );
          break;
        }

        visited.add(parentStat);

        const nativeParent = nativeByStat.get(parentStat);

        if (!nativeParent) {
          break;
        }

        const parent = byEntity.get(nativeParent.entity);

        if (parent) {
          if (parent.group !== child.group) {
            hierarchyWarnings.add(
              'Compteurs imbriqués répartis entre GRID et LOAD.'
            );
          }

          if (parent !== child) {
            parent.children.push(child);
          }

          break;
        }

        parentStat = nativeParent.parentStat;
      }
    }

    // Subtract direct children's raw power.
    // Grandchildren are already included in their parent.
    // This prevents double counting at every hierarchy level.
    for (const parent of consumers) {
      if (!parent.children.length) {
        continue;
      }

      if (
        parent.rawPower == null ||
        parent.children.some(child => child.rawPower == null)
      ) {
        parent.power = null;

        parent.measurementIssue =
          parent.rawPower == null
            ? parent.measurementIssue
            : 'Sous-compteurs indisponibles : ' +
              parent.children
                .filter(child => child.rawPower == null)
                .map(child => child.name)
                .join(', ');

        continue;
      }

      const childrenPower = parent.children.reduce(
        (sum, child) => sum + child.rawPower,
        0
      );

      const residual = parent.rawPower - childrenPower;

      if (residual < -1) {
        hierarchyWarnings.add(
          `Mesures incohérentes : ${parent.name}.`
        );
      }

      parent.power = residual < -1
        ? null
        : Math.max(0, residual);

      if (residual < -1) {
        parent.transientIssue = true;

        parent.measurementIssue =
          'Compteur brut : ' +
          parent.rawPower.toFixed(1) + ' W ; ' +
          'sous-compteurs : ' +
          childrenPower.toFixed(1) + ' W ; ' +
          'écart : ' + residual.toFixed(1) + ' W';
      }
    }

    const sortConsumers = items =>
      items.sort((a, b) =>
        (b.power ?? -Infinity) -
        (a.power ?? -Infinity)
      );

    return {
      essential: sortConsumers(
        consumers.filter(item => item.group === 'essential')
      ),

      nonEssential: sortConsumers(
        consumers.filter(item => item.group === 'non_essential')
      ),

      autoNon,
      missingPowerCount,
      hierarchyWarnings: [...hierarchyWarnings],

      discoveryPending:
        autoNon && !this._energyDevices,

      discoveryError:
        Boolean(this._energyPrefsError)
    };
  }

  getCardSize() {
    return 7;
  }


  // ==========================================================
  // INCREMENTAL DOM RENDERING
  // ==========================================================

  _nodeKey(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }

    const tag = node.localName;

    // Stable identity for interactive elements.
    for (const attr of [
      'id',
      'data-consumers',
      'data-consumer-entity',
      'data-consumer-segment',
      'data-entity'
    ]) {
      if (node.hasAttribute(attr)) {
        return `${tag}:${attr}:${node.getAttribute(attr)}`;
      }
    }

    // Stable identity for SVG text and geometry.
    if (node.namespaceURI === 'http://www.w3.org/2000/svg') {
      switch (tag) {
        case 'text':
        case 'rect':
          return `${tag}:${node.getAttribute('x')}:${node.getAttribute('y')}`;

        case 'path':
          return `path:${node.getAttribute('d')}:${
            node.classList.contains('flow') ? 'animated' : 'static'
          }`;

        case 'circle':
          return `circle:${node.getAttribute('cx')}:${node.getAttribute('cy')}`;

        case 'g': {
          const transform = node.getAttribute('transform');

          if (transform) {
            return `g:${transform}`;
          }

          const rect = node.firstElementChild;

          if (rect?.localName === 'rect') {
            return `panel:${rect.getAttribute('x')}:${rect.getAttribute('y')}`;
          }

          break;
        }
      }
    }

    return null;
  }

  _compatibleNodes(current, next) {
    if (current.nodeType !== next.nodeType) {
      return false;
    }

    if (current.nodeType === Node.ELEMENT_NODE) {
      return (
        current.localName === next.localName &&
        current.namespaceURI === next.namespaceURI
      );
    }

    return true;
  }

  _patchAttributes(current, next) {
    // Remove obsolete attributes.
    for (const attr of Array.from(current.attributes)) {
      if (!next.hasAttributeNS(
        attr.namespaceURI,
        attr.localName
      )) {
        current.removeAttributeNS(
          attr.namespaceURI,
          attr.localName
        );
      }
    }

    // Only update attributes whose values have changed.
    for (const attr of Array.from(next.attributes)) {
      if (
        current.getAttributeNS(
          attr.namespaceURI,
          attr.localName
        ) !== attr.value
      ) {
        current.setAttributeNS(
          attr.namespaceURI,
          attr.name,
          attr.value
        );
      }
    }

    // Checkbox state is a DOM property as well as an attribute.
    if (
      current.localName === 'input' &&
      current.type === 'checkbox' &&
      current.checked !== next.checked
    ) {
      current.checked = next.checked;
    }
  }

  _patchNode(current, next) {
    if (current.nodeType === Node.TEXT_NODE ||
        current.nodeType === Node.COMMENT_NODE) {

      if (current.nodeValue !== next.nodeValue) {
        current.nodeValue = next.nodeValue;
      }

      return;
    }

    if (current.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const detailsOpen =
      current.localName === 'details'
        ? current.open
        : null;

    this._patchAttributes(current, next);
    this._patchChildren(current, next);

    if (detailsOpen != null) {
      current.open = detailsOpen;
    }
  }

  _patchChildren(parent, nextParent) {
    const existing = Array.from(parent.childNodes);
    const desired = Array.from(nextParent.childNodes);

    const used = new Set();
    const keyed = new Map();

    // Index existing keyed nodes.
    for (const node of existing) {
      const key = this._nodeKey(node);

      if (key !== null) {
        if (!keyed.has(key)) {
          keyed.set(key, []);
        }

        keyed.get(key).push(node);
      }
    }

    let cursor = parent.firstChild;

    for (const next of desired) {
      const key = this._nodeKey(next);

      let current = null;

      if (key !== null) {
        // Preserve identity even if the element changes position.
        current = (keyed.get(key) || []).find(node =>
          !used.has(node) &&
          this._compatibleNodes(node, next)
        );
      } else {
        // Reuse compatible unkeyed elements.
        if (
          cursor &&
          !used.has(cursor) &&
          this._nodeKey(cursor) === null &&
          this._compatibleNodes(cursor, next)
        ) {
          current = cursor;
        } else {
          current = existing.find(node =>
            !used.has(node) &&
            this._nodeKey(node) === null &&
            this._compatibleNodes(node, next)
          );
        }
      }

      if (current) {
        used.add(current);

        // Update the existing node, without replacing it.
        this._patchNode(current, next);

        // Move only when necessary, for example when sorting
        // consumers by instantaneous power.
        if (current !== cursor) {
          parent.insertBefore(current, cursor);
        }
      } else {
        current = next.cloneNode(true);
        parent.insertBefore(current, cursor);
      }

      cursor = current.nextSibling;
    }

    // Remove only elements that are no longer required.
    for (const node of existing) {
      if (!used.has(node) && node.parentNode === parent) {
        node.remove();
      }
    }
  }

  _patchDOM(html) {
    // Parse the next representation outside the visible DOM.
    if (!this._renderTemplate) {
      this._renderTemplate = document.createElement('template');
    }

    this._renderTemplate.innerHTML = html;

    const root = this.shadowRoot;

    // First render: build the card once.
    if (!root.hasChildNodes()) {
      root.appendChild(
        this._renderTemplate.content.cloneNode(true)
      );

      return;
    }

    // Remember focus in case a consumer row changes position.
    const focused = root.activeElement;

    // Subsequent renders: patch only changed nodes.
    this._patchChildren(
      root,
      this._renderTemplate.content
    );

    // Moving a focused element can cause focus loss.
    if (
      focused &&
      focused.isConnected &&
      root.activeElement !== focused
    ) {
      focused.focus({ preventScroll: true });
    }
  }

  render() {
    if (!this.config || !this._hass) return;

    this._refreshEnergyPreferences();
    this._refreshBatteryHistory();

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

    const tolerance = Number.isFinite(
      Number(this.config.measurement_tolerance ?? 30)
    )
      ? Math.max(
          0,
          Number(this.config.measurement_tolerance ?? 30)
        )
      : 30;

    const tolerancePercent = Number(
      this.config.measurement_tolerance_percent ?? 5
    );

    const toleranceFor = load => Math.max(
      tolerance,
      Math.max(0, load ?? 0) *
        (
          Number.isFinite(tolerancePercent)
            ? Math.max(0, tolerancePercent)
            : 5
        ) / 100
    );

    const gracePeriod = Number.isFinite(
      Number(this.config.measurement_grace_period ?? 15)
    )
      ? Math.max(
          0,
          Number(this.config.measurement_grace_period ?? 15)
        ) * 1000
      : 15000;

    const measurementNow = Date.now();

    this._measurementCache ??= new Map();

    const stabilize = (key, value, transient) => {
      let entry = this._measurementCache.get(key);

      if (value != null && Number.isFinite(value)) {
        this._measurementCache.set(key, {
          value,
          invalidSince: null
        });

        return {
          value,
          held: false,
          pending: false
        };
      }

      if (!transient) {
        this._measurementCache.delete(key);

        return {
          value: null,
          held: false,
          pending: false
        };
      }

      if (!entry) {
        entry = {
          value: null,
          invalidSince: measurementNow
        };

        this._measurementCache.set(key, entry);
      }

      entry.invalidSince ??= measurementNow;

      const pending =
        measurementNow - entry.invalidSince < gracePeriod;

      const held = pending && entry.value != null;

      return {
        value: held ? entry.value : null,
        held,
        pending
      };
    };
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

    const nonSample = stabilize(
      'grid-load',
      normalizeLoad(rawNon),
      rawNon != null && rawNon < -tolerance
    );

    const essentialSample = stabilize(
      'essential-load',
      normalizeLoad(rawEssential),
      rawEssential != null && rawEssential < -tolerance
    );

    const non = nonSample.value;
    const essential = essentialSample.value;

    const displayMeasurement = sample =>
      (sample.held ? '~ ' : '') + w(sample.value);

    const total =
      non == null || essential == null
        ? null
        : non + essential;

    const invalidLoad =
      (
        rawNon != null &&
        rawNon < -tolerance &&
        !nonSample.pending
      ) ||
      (
        rawEssential != null &&
        rawEssential < -tolerance &&
        !essentialSample.pending
      );

    // =========================================================
    // SUB-METERS AND CONSUMERS
    // =========================================================


    const consumerData = this._buildConsumers();

    const essentialConsumers = consumerData.essential;
    const nonConsumers = consumerData.nonEssential;

    const sumConsumers = consumers => {
      if (consumers.some(item => item.power == null)) {
        return null;
      }

      return consumers.reduce(
        (sum, item) => sum + item.power,
        0
      );
    };

    // Select the two largest active consumers per group.
    const topConsumers = consumers => [...consumers]
      .filter(item =>
        Number.isFinite(item.power) && item.power > 1
      )
      .sort((a, b) =>
        b.power - a.power ||
        a.entity.localeCompare(b.entity)
      )
      .slice(0, 2);

    const topEssential = topConsumers(essentialConsumers);
    const topNonEssential = topConsumers(nonConsumers);

    const essentialMeasured =
      sumConsumers(essentialConsumers);

    const nonMeasured =
      consumerData.discoveryPending ||
      (
        consumerData.autoNon &&
        consumerData.missingPowerCount > 0
      )
        ? null
        : sumConsumers(nonConsumers);

    const otherSample = (
      key,
      rawLoad,
      measured,
      consumers,
      incomplete = false
    ) => {
      const invalid = consumers.filter(
        item => item.power == null
      );

      const genuinelyUnavailable = invalid.some(
        item => !item.transientIssue
      );

      if (
        rawLoad == null ||
        incomplete ||
        genuinelyUnavailable
      ) {
        return stabilize(key, null, false);
      }

      if (
        rawLoad < -tolerance ||
        invalid.length ||
        measured == null
      ) {
        return stabilize(key, null, true);
      }

      const residual =
        Math.max(0, rawLoad) - measured;

      return stabilize(
        key,
        residual < -toleranceFor(rawLoad)
          ? null
          : Math.max(0, residual),
        residual < -toleranceFor(rawLoad)
      );
    };

    const essentialOtherSample = otherSample(
      'essential-other',
      rawEssential,
      essentialMeasured,
      essentialConsumers
    );

    const nonOtherSample = otherSample(
      'grid-other',
      rawNon,
      nonMeasured,
      nonConsumers,
      consumerData.discoveryPending ||
      (
        consumerData.autoNon &&
        consumerData.missingPowerCount > 0
      )
    );

    const essentialOther = essentialOtherSample.value;
    const nonOther = nonOtherSample.value;

    const essentialMismatch =
      rawEssential != null &&
      rawEssential >= -tolerance &&
      essentialMeasured != null &&
      essentialMeasured >
        Math.max(0, rawEssential) + toleranceFor(rawEssential) &&
      !essentialOtherSample.pending;

    const nonMismatch =
      rawNon != null &&
      rawNon >= -tolerance &&
      nonMeasured != null &&
      nonMeasured >
        Math.max(0, rawNon) + toleranceFor(rawNon) &&
      !nonOtherSample.pending;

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

    const autonomyOptions = this._batteryAutonomyOptions();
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

      // Follow Home Assistant battery state colors.
      batterySoc: !validSoc
        ? 'var(--disabled-text-color, #9e9e9e)'
        : soc >= 70
          ? 'var(--state-sensor-battery-high-color, #4caf50)'
          : soc >= 30
            ? 'var(--state-sensor-battery-medium-color, #ff9800)'
            : 'var(--state-sensor-battery-low-color, #f44336)',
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
      x, y, width, height, color, key, body, group = null
    ) => `
      <g ${
        group
          ? `data-consumers="${esc(group)}" tabindex="0" role="button" aria-label="Afficher les consommateurs"`
          : key && e[key]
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
      // Give house icons more breathing room.
      const scale = name === 'house' ? 0.78 : 1;
      const paths = {
        solar:
          'M-24 -16 H24 L30 12 H-30 Z M-27 -2 H27 M-8 -16 L-10 12 M8 -16 L10 12 M0 12 V23 M-15 23 H15',

        grid:
          'M-18 25 L-7 -16 L0 -27 L7 -16 L18 25 M-7 -16 H7 M-24 -11 H24 L7 -20 H-7 Z M-29 3 H29 L10 -7 H-10 Z M-24 -11 V-5 M24 -11 V-5 M-29 3 V9 M29 3 V9 M-10 -3 L12 12 L-18 25 M10 -3 L-12 12 L18 25 M-12 12 H12 M-23 25 H23',

        house:
          'M-27 -3 L0 -25 L27 -3 M-20 -9 V24 H20 V-9 M-7 24 V7 H7 V24',

        inverter:
          'M-25 -29 H25 V29 H-25 Z M-17 -20 H17 V-8 H-17 Z M-13 12 Q-6 0 0 12 T13 12'
      };

      return `
        <g
          transform="translate(${x} ${y}) scale(${scale})"
          stroke="${color}"
          stroke-width="2.5"
          stroke-linejoin="round"
          stroke-linecap="round"
          fill="none"
        >
          <path
            d="${paths[name]}"
            vector-effect="non-scaling-stroke"
          />
        </g>
      `;
    };

    const small = (x, y, item) => {
      if (!item) return '';

      return `
        <g
          data-entity="${esc(item.entity)}"
          tabindex="0"
          role="button"
          aria-label="${esc(item.name)}"
        >
          <title>${esc(item.name)} : ${esc(w(item.power))}</title>

          <rect
            class="panel"
            x="${x}"
            y="${y}"
            width="104"
            height="53"
            rx="12"
            stroke="${esc(item.color)}"
          />

          <foreignObject
            x="${x + 5}"
            y="${y + 4}"
            width="94"
            height="23"
          >
            <div
              xmlns="http://www.w3.org/1999/xhtml"
              class="top-consumer-label"
            >
              <ha-icon
                icon="${esc(item.icon)}"
                style="color:${esc(item.color)}"
              ></ha-icon>
              <span>${esc(item.name)}</span>
            </div>
          </foreignObject>

          ${txt(
            x + 52,
            y + 43,
            w(item.power),
            'medium',
            item.color
          )}
        </g>
      `;
    };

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

    const batteryFill = validSoc ? soc : 0;

    const batteryGraphic = `
      <rect
        x="365" y="397"
        width="70" height="30"
        rx="4"
        fill="none"
        stroke="${C.batterySoc}"
        stroke-width="2"
      />
      <rect
        x="435" y="406"
        width="5" height="12"
        fill="${C.batterySoc}"
      />
      <rect
        x="369" y="401"
        width="${62 * batteryFill / 100}"
        height="22"
        rx="2"
        fill="${C.batterySoc}"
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
            displayMeasurement(essentialSample) + (essentialMismatch ? ' *' : ''),
            'power', C.load
          ) +
          txt(
            680, 495,
            'Voir les consommateurs ›',
            'small'
          ),
          'essential'
        )}

        ${small(570, 515, topEssential[0])}

        ${small(686, 515, topEssential[1])}

        ${panel(
          570, 578, 220, 52, C.load, null,

          txt(680, 596, 'Non identifiés', 'tiny') +
          txt(
            680, 618,
            displayMeasurement(essentialOtherSample),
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
            displayMeasurement(nonSample) + (nonMismatch ? ' *' : ''),
            'power', C.grid
          ) +
          txt(
            120, 495,
            'Voir les consommateurs ›',
            'small'
          ),
          'non_essential'
        )}

        ${small(10, 515, topNonEssential[0])}

        ${small(126, 515, topNonEssential[1])}

        ${panel(
          10, 578, 220, 52, C.grid, null,

          txt(120, 596, 'Non identifiés', 'tiny') +
          txt(
            120, 618,
            displayMeasurement(nonOtherSample),
            'medium', C.grid
          )
        )}

        ${panel(
          270, 380, 260, 250, C.batterySoc, 'soc',

          batteryGraphic +

          txt(
            400, 454,
            fmt(soc) + ' % | ' + fmt(min) + ' %',
            'power', C.batterySoc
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

          (autonomyOptions.showInstant ?
            txt(400, 542, 'Instant. : ' + batteryDuration, 'small', C.battery) +
            txt(400, 557, batteryEta, 'tiny', C.battery) : '') +

          autonomyOptions.periods.map((period, index) => {
            const history = this._batteryHistory;
            const avg = history && Date.now() - history.end <= autonomyOptions.refresh * 2
              ? history.averages[period] : null;
            const estimate = avg != null && avg > 5 && remaining != null
              ? Math.ceil(remaining * 60000 / avg) : null;
            const label = estimate != null && Number.isFinite(estimate) ? duration(estimate) : '—';
            const powerLabel = avg == null ? 'Historique incomplet ou indisponible' : `${fmt(avg)} W nets (positif = décharge)`;
            return `<g><title>${esc(powerLabel)}</title>${txt(400, 574 + index * 14,
              `${period} min : ${label}` + (autonomyOptions.showPower && avg != null ? ` · ${fmt(avg)} W` : ''),
              'tiny', C.battery)}</g>`;
          }).join('') +

          txt(
            400, 623,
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


    // Preserve dialog scroll position during HA state updates.
    const previousList = this.shadowRoot.querySelector(
      '.consumer-list'
    );

    const previousScroll = previousList?.scrollTop ?? 0;

    const activeGroup = this._consumerGroup;

    const dialogConsumers =
      activeGroup === 'essential'
        ? essentialConsumers
        : nonConsumers;

    const dialogTotal =
      activeGroup === 'essential'
        ? essential
        : non;

    const dialogMeasured =
      activeGroup === 'essential'
        ? essentialMeasured
        : nonMeasured;

    const dialogOther =
      activeGroup === 'essential'
        ? essentialOther
        : nonOther;

    const dialogColor =
      activeGroup === 'essential'
        ? C.load
        : C.grid;

    const dialogTitle =
      activeGroup === 'essential'
        ? 'Maison secourue'
        : 'Maison non secourue';

    const knownSubtotal = dialogConsumers.reduce(
      (sum, item) => sum + (item.power ?? 0),
      0
    );

    const unavailableConsumers = dialogConsumers.filter(
      item => item.power == null &&
        !item.transientIssue
    );

    const inconsistentConsumers = dialogConsumers.filter(
      item => item.power == null &&
        item.transientIssue
    );

    const unavailableCount =
      unavailableConsumers.length;

    const consumerDiagnostic = item =>
      item.name + ' (' + item.entity + ') : ' +
      (item.measurementIssue ?? 'Mesure invalide');

    const diagnosticWarning = (message, items) => `
      <details class="consumer-warning consumer-diagnostic">
        <summary title="${esc(          items.map(consumerDiagnostic).join('\n')
        )}">
          ${esc(message)} &#9432;
        </summary>

        <div class="consumer-diagnostic-list">
          ${items.map(item => `
            <button
              type="button"
              data-consumer-entity="${esc(item.entity)}"
              class="consumer-diagnostic-item"
            >
              <strong>${esc(item.name)}</strong>
              <span>${esc(item.entity)}</span>
              <span>${esc(item.measurementIssue)}</span>
            </button>
          `).join('')}
        </div>
      </details>
    `;

    const dialogOtherSample =
      activeGroup === 'essential'
        ? essentialOtherSample
        : nonOtherSample;

    const dialogLoadSample =
      activeGroup === 'essential'
        ? essentialSample
        : nonSample;

    const coverage =
      dialogTotal != null &&
      dialogTotal > 0 &&
      dialogMeasured != null
        ? dialogMeasured / dialogTotal * 100
        : null;

    const barWidth = power => {
      if (
        power == null ||
        dialogTotal == null ||
        dialogTotal <= 0
      ) {
        return 0;
      }

      return Math.min(
        100,
        Math.max(0, power / dialogTotal * 100)
      );
    };

    const visibleConsumers = dialogConsumers.filter(
      item =>
        !this._hideInactiveConsumers ||
        item.power == null ||
        item.power > 1
    );


    const dialogWarnings = [
      ...consumerData.hierarchyWarnings
    ];

    if (
      activeGroup === 'non_essential' &&
      consumerData.discoveryPending
    ) {
      dialogWarnings.push(
        consumerData.discoveryError
          ? 'Impossible de récupérer les consommateurs Énergie.'
          : 'Chargement des consommateurs Énergie…'
      );
    } else if (consumerData.discoveryError) {
      dialogWarnings.push(
        'Préférences Énergie non actualisées.'
      );
    }

    if (
      activeGroup === 'non_essential' &&
      consumerData.autoNon &&
      consumerData.missingPowerCount
    ) {
      dialogWarnings.push(
        `${consumerData.missingPowerCount} consommateur(s) ` +
        'sans capteur de puissance instantanée.'
      );
    }

    // Sort coverage segments by descending instantaneous power.
    // Keep native color order as a deterministic tie-breaker.
    const coverageConsumers = [...dialogConsumers]
      .filter(item => item.power != null && item.power > 0)
      .sort((a, b) =>
        b.power - a.power ||
        a.colorIndex - b.colorIndex ||
        a.entity.localeCompare(b.entity)
      );

    // Avoid overflowing the bar when measurements exceed total.
    const coverageDenominator =
      dialogTotal != null && dialogTotal > 0
        ? Math.max(dialogTotal, knownSubtotal)
        : null;

    const coverageSegments = coverageDenominator
      ? coverageConsumers.map(item => `
          <div
            class="consumer-segment"
            data-consumer-segment="${esc(item.entity)}"
            title="${esc(item.name)} : ${esc(w(item.power))}"
            style="
              width:${item.power / coverageDenominator * 100}%;
              background:${esc(item.color)};
            "
          ></div>
        `).join('')
      : '';

    const consumerDialog = activeGroup ? `
      <div class="consumer-overlay">
        <section
          class="consumer-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="${esc(dialogTitle)}"
          style="--consumer-color:${dialogColor}"
        >
          <header class="consumer-header">
            <div>
              <h3>${esc(dialogTitle)}</h3>
              <span>
                ${dialogConsumers.length} consommateurs
              </span>
            </div>

            <button
              type="button"
              class="consumer-close"
              aria-label="Fermer"
            >
              <ha-icon icon="mdi:close"></ha-icon>
            </button>
          </header>

          <div class="consumer-summary">
            <div>
              <span>Consommation totale</span>
              <strong>${w(dialogTotal)}</strong>
            </div>

            <div>
              <span>
                ${unavailableCount
                  ? 'Sous-total disponible'
                  : 'Consommation identifiée'}
              </span>
              <strong>${w(knownSubtotal)}</strong>
            </div>
          </div>

          <div class="consumer-coverage">
            <div class="consumer-track">
              ${coverageSegments}
            </div>

            <span>
              ${coverage == null
                ? 'Couverture indéterminée'
                : fmt(coverage, 1) + ' % identifiés'}
            </span>
          </div>

          ${dialogWarnings.map(message => `
            <div class="consumer-warning">
              ${esc(message)}
            </div>
          `).join('')}

          ${unavailableCount
            ? diagnosticWarning(
                unavailableCount +
                ' capteur(s) indisponible(s). ' +
                'Le total identifié est incomplet.',
                unavailableConsumers
              )
            : ''}

          ${inconsistentConsumers.length
            ? diagnosticWarning(
                inconsistentConsumers.length +
                ' compteur(s) avec mesures incohérentes.',
                inconsistentConsumers
              )
            : ''}

          ${dialogOtherSample.held || dialogLoadSample.held
            ? `
              <div class="consumer-warning">
                Synchronisation des mesures en cours.
                Dernière valeur cohérente conservée.
              </div>
            `
            : ''}

          ${coverage != null && coverage > 100 ? `
            <div class="consumer-warning">
              Les mesures dépassent le total calculé.
              Vérifier les doublons et la synchronisation.
            </div>
          ` : ''}

          <label class="consumer-filter">
            <input
              type="checkbox"
              class="consumer-hide-inactive"
              ${this._hideInactiveConsumers ? 'checked' : ''}
            />
            Masquer les consommateurs ≤ 1 W
          </label>

          <div class="consumer-list">
            ${visibleConsumers.map(item => `
              <button
                type="button"
                class="consumer-row"
                data-consumer-entity="${esc(item.entity)}"
                style="--consumer-color:${esc(item.color)}"
                title="${esc(
                  item.children.length
                    ? item.name +
                      ' — compteur brut : ' +
                      w(item.rawPower) +
                      ' — hors sous-compteurs : ' +
                      w(item.power)
                    : item.name
                )}" 
              >
                <ha-icon icon="${esc(item.icon)}"></ha-icon>

                <div class="consumer-details">
                  <div class="consumer-name">
                    <span>${esc(item.name)}</span>
                    <strong>${w(item.power)}</strong>
                  </div>

                  <div class="consumer-track">
                    <div
                      class="consumer-fill"
                      style="width:${barWidth(item.power)}%"
                    ></div>
                  </div>
                </div>

                <span class="consumer-percent">
                  ${item.power != null &&
                    dialogTotal != null &&
                    dialogTotal > 0
                    ? fmt(item.power / dialogTotal * 100, 1) + ' %'
                    : '—'}
                </span>
              </button>
            `).join('')}

            ${visibleConsumers.length === 0 ? `
              <div class="consumer-empty">
                Aucun consommateur actif.
              </div>
            ` : ''}
          </div>

          <footer class="consumer-footer">
            <ha-icon icon="mdi:help-circle-outline"></ha-icon>
            <span>Consommation non identifiée</span>
            <strong>${w(dialogOther)}</strong>
          </footer>
        </section>
      </div>
    ` : '';

    this._patchDOM(`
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

        .top-consumer-label {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          width: 100%;
          height: 100%;
          font-size: 11px;
          color: var(--primary-text-color);
          overflow: hidden;
          box-sizing: border-box;
        }

        .top-consumer-label ha-icon {
          --mdc-icon-size: 15px;
          width: 15px;
          height: 15px;
          flex: 0 0 15px;
        }

        .top-consumer-label span {
          min-width: 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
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


        [data-consumers] {
          cursor: pointer;
        }

        [data-consumers]:hover .panel,
        [data-consumers]:focus .panel {
          stroke-width: 2.5;
        }

        .consumer-overlay {
          position: fixed;
          inset: 0;
          z-index: 10000;
          background: rgba(0, 0, 0, .65);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          box-sizing: border-box;
        }

        .consumer-dialog {
          width: 580px;
          max-width: 100%;
          max-height: 85vh;
          max-height: 85dvh;
          display: flex;
          flex-direction: column;
          min-height: 0;
          background: var(
            --card-background-color,
            #202124
          );
          color: var(--primary-text-color);
          border: 1px solid var(--consumer-color);
          border-radius: 16px;
          overflow: hidden;
          box-shadow: 0 16px 48px rgba(0,0,0,.4);
        }

        .consumer-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 18px 20px;
        }

        .consumer-header h3 {
          color: var(--consumer-color);
          font-size: 21px;
          margin: 0 0 4px;
        }

        .consumer-header span {
          font-size: 12px;
          color: var(--secondary-text-color);
        }

        .consumer-close {
          border: 0;
          background: transparent;
          color: inherit;
          cursor: pointer;
          padding: 8px;
        }

        .consumer-summary {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
          padding: 0 20px 14px;
        }

        .consumer-summary > div {
          background: var(
            --secondary-background-color,
            rgba(128,128,128,.1)
          );
          border-radius: 10px;
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .consumer-summary span {
          font-size: 12px;
          color: var(--secondary-text-color);
        }

        .consumer-summary strong {
          font-size: 24px;
          color: var(--consumer-color);
        }

        .consumer-coverage {
          padding: 0 20px 12px;
          text-align: center;
          font-size: 12px;
        }

        .consumer-track {
          height: 6px;
          background: rgba(128,128,128,.2);
          border-radius: 5px;
          overflow: hidden;
        }

        .consumer-fill {
          height: 100%;
          background: var(--consumer-color);
          border-radius: 5px;
        }

        .consumer-coverage .consumer-track {
          display: flex;
          height: 12px;
          margin-bottom: 6px;
          background: #6f6f6f;
          overflow: hidden;
        }

        .consumer-segment {
          height: 100%;
          flex: 0 0 auto;
          min-width: 0;
        }

        .consumer-footer ha-icon {
          color: #6f6f6f;
        }

        .consumer-filter {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px 20px 12px;
          font-size: 13px;
          cursor: pointer;
        }

        .consumer-filter input {
          accent-color: var(--consumer-color);
        }

        .consumer-list {
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          overscroll-behavior: contain;
          padding: 0 16px;
        }

        .consumer-row {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 12px 4px;
          border: 0;
          border-bottom: 1px solid rgba(128,128,128,.15);
          background: transparent;
          color: inherit;
          text-align: left;
          font: inherit;
          cursor: pointer;
        }

        .consumer-row:hover {
          background: rgba(128,128,128,.08);
        }

        .consumer-row ha-icon {
          flex-shrink: 0;
          color: var(--consumer-color);
          --mdc-icon-size: 24px;
        }

        .consumer-details {
          flex: 1;
          min-width: 0;
        }

        .consumer-name {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          margin-bottom: 7px;
          font-size: 13px;
        }

        .consumer-name strong {
          white-space: nowrap;
          font-size: 15px;
        }

        .consumer-percent {
          width: 58px;
          text-align: right;
          flex-shrink: 0;
          font-size: 12px;
          color: var(--secondary-text-color);
        }

        .consumer-footer {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 16px 20px;
          border-top: 1px solid rgba(128,128,128,.25);
          font-size: 13px;
        }

        .consumer-footer strong {
          margin-left: auto;
          white-space: nowrap;
          color: var(--consumer-color);
          font-size: 18px;
        }

        .consumer-warning {
          padding: 5px 20px;
          color: #e5a52b;
          font-size: 12px;
        }

        .consumer-diagnostic summary {
          cursor: pointer;
        }

        .consumer-diagnostic-list {
          display: flex;
          flex-direction: column;
          gap: 6px;
          margin-top: 8px;
        }

        .consumer-diagnostic-item {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 4px;
          padding: 8px;
          border: 1px solid var(--divider-color);
          border-radius: 6px;
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font: inherit;
          text-align: left;
          overflow-wrap: anywhere;
          cursor: pointer;
        }

        .consumer-diagnostic-item span {
          font-size: 11px;
          color: var(--secondary-text-color);
        }

        .consumer-empty {
          padding: 24px;
          text-align: center;
          color: var(--secondary-text-color);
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
      ${consumerDialog}
`);

    // =========================================================
    // HOME ASSISTANT INTERACTIONS AND CONSUMER DIALOG
    // =========================================================


    const closeConsumers = () => {
      this._consumerGroup = null;
      this.render();
    };

    this.shadowRoot
      .querySelectorAll('[data-consumers]')
      .forEach(el => {
        const open = () => {
          this._consumerGroup = el.dataset.consumers;
          this.render();
        };

        el.onclick = open;

        el.onkeydown = ev => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            open();
          }
        };
      });

    const overlay = this.shadowRoot.querySelector(
      '.consumer-overlay'
    );

    if (overlay) {
      overlay.onclick = ev => {
        if (ev.target === overlay) {
          closeConsumers();
        }
      };

      overlay.onkeydown = ev => {
        if (ev.key === 'Escape') {
          closeConsumers();
        }
      };

      const closeButton = overlay.querySelector(
        '.consumer-close'
      );

      closeButton.onclick = closeConsumers;

      const filter = overlay.querySelector(
        '.consumer-hide-inactive'
      );

      filter.onchange = ev => {
        this._hideInactiveConsumers = ev.target.checked;
        this.render();
      };

      const list = overlay.querySelector(
        '.consumer-list'
      );

      list.scrollTop = previousScroll;

      overlay.querySelectorAll(
        '[data-consumer-entity]'
      ).forEach(el => {
        el.onclick = () => {
          const entityId = el.dataset.consumerEntity;

          closeConsumers();

          this.dispatchEvent(
            new CustomEvent('hass-more-info', {
              detail: { entityId },
              bubbles: true,
              composed: true
            })
          );
        };
      });
    }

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
  '%c DEYE POWER FLOW CARD %c v1.7.0 ',
  'color: white; background: #3298e8; font-weight: bold;',
  'color: white; background: #555;'
);
