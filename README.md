# DEYE Power Flow Card

A custom Lovelace card for Home Assistant designed to visualize
the real-time power flows of a DEYE hybrid solar inverter.

Unlike conventional power flow cards, this card distinguishes
between essential (LOAD) and non-essential (GRID) household
consumers.

It also integrates with the native Home Assistant Energy
dashboard to automatically discover individual consumers.

[![GitHub release](https://img.shields.io/github/v/release/florianroulet/deye-power-flow-card-repo)](https://github.com/florianroulet/deye-power-flow-card-repo/releases)
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz/)

## Features

### Power flow visualization

- Real-time animated power flows.
- Grid import and export.
- Essential household consumption (LOAD).
- Non-essential household consumption (GRID).
- AC-coupled solar production through the GEN port.
- DC solar production with up to three MPPT inputs.
- Battery charging and discharging.
- Battery state of charge.
- Battery capacity and remaining energy.
- Daily energy statistics.
- Inverter temperatures, status, alarms and faults.
- Automatic DC solar section visibility.
- Responsive layout.

### Individual consumers

- Automatic consumer discovery from the Home Assistant
  Energy dashboard.
- Automatic separation of essential and non-essential
  consumers.
- Native Home Assistant Energy Sankey colors.
- Interactive consumer details.
- Individual power and percentage indicators.
- Multicolored consumption coverage bar.
- Unidentified consumption calculation.
- Nested meter support with double-counting prevention.
- Optional consumer names, icons and color overrides.
- Optional consumer exclusions.
- Filter to hide inactive consumers.
- Direct access to Home Assistant entity details.

### Performance

- Configurable data refresh interval.
- Incremental DOM updates.
- Stable SVG animations.
- No full card reconstruction on each state update.
- Stable consumer colors regardless of power sorting.
- Cached Energy dashboard preferences.
- Automatic preference refresh every five minutes.

## Installation

### HACS (recommended)

[![Open your Home Assistant instance and add this repository to HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=florianroulet&repository=deye-power-flow-card-repo&category=plugin)

Alternatively:

1. Open HACS.
2. Open the custom repositories menu.
3. Add the following repository:

   https://github.com/florianroulet/deye-power-flow-card-repo

4. Select the Dashboard category.
5. Download DEYE Power Flow Card.
6. Reload your Home Assistant frontend.

### Manual installation

1. Download `deye-power-flow-card.js` from the repository.
2. Copy the file to `/config/www/`.
3. Open Home Assistant dashboard resources.
4. Add a JavaScript module resource:

   `/local/deye-power-flow-card.js?v=1.6.6`

5. Add a manual card to your dashboard.
6. Use the provided `deye-power-flow-card.yaml` as a
   configuration example.
7. Adapt the entity IDs to your installation.

## System topology

The card is designed around the following inverter topology:

```mermaid
flowchart TD
    GRID[Public grid] <--> METER[External grid meter]
    METER <--> HOUSE[Non-essential consumers]
    METER <--> INV[DEYE hybrid inverter - GRID port]
    INV --> LOAD[Essential consumers - LOAD port]
    AC[AC-coupled solar] --> INV
    DC[DC solar - MPPT] --> INV
    BAT[Battery] <--> INV
```

The external grid meter measures the power exchanged with
the public grid.

The inverter GRID port power measures the power exchanged
between the inverter and the household electrical network.

These are two different measurements and must not be
confused.

## Configuration

The repository includes a complete example configuration:

[deye-power-flow-card.yaml](./deye-power-flow-card.yaml)

The example is based on the original installation.
Entity IDs must be adapted to your own Home Assistant setup.

### General options

| Option | Default | Description |
|--------|---------|-------------|
| `type` | Required | `custom:deye-power-flow-card` |
| `title` | Optional | Card title |
| `battery_capacity_kwh` | Installation dependent | Nominal battery capacity in kWh |
| `refresh_interval` | `5` | Power data refresh interval in seconds |
| `show_dc` | Automatic | Force or hide DC solar production |
| `entities` | Required | Power and energy sensor mapping |
| `consumers` | Optional | Individual consumer configuration |

Example:

```yaml
type: custom:deye-power-flow-card
title: Solar installation
battery_capacity_kwh: 17.1
refresh_interval: 1
```

Add the `entities` section from the example configuration.

### DC solar visibility

The DC solar section is automatically displayed when the
MPPT inputs produce power.

To always display the DC solar section:

```yaml
show_dc: true
```

To always hide it:

```yaml
show_dc: false
```

Omit this option to enable automatic visibility.

## Energy dashboard integration

Since version 1.6.0, individual consumers can be automatically
discovered from the native Home Assistant Energy dashboard.

The card retrieves Energy preferences using the Home Assistant
WebSocket API:

```text
energy/get_prefs
```

The following Energy device properties are used:

| Property | Purpose |
|----------|---------|
| `stat_consumption` | Energy statistic identifier |
| `stat_rate` | Instantaneous power entity |
| `name` | Custom consumer name |
| `included_in_stat` | Parent energy meter |

For automatic discovery, configure your individual devices
in the Home Assistant Energy dashboard and associate them
with an instantaneous power sensor.

An energy sensor in kWh alone is not sufficient to display
real-time power consumption.

### Automatic consumer discovery

This is the recommended configuration.

Only essential consumers need to be explicitly configured.

```yaml
consumers:
  essential:
    - sensor.office_computer_power
    - sensor.office_air_conditioning_power
```

All other consumers configured in the Energy dashboard
are automatically assigned to the non-essential group.

The card does not automatically detect the physical wiring
of your devices. The essential consumer list must accurately
represent the devices connected to the inverter LOAD circuit.

Adding a new device to the Energy dashboard automatically
adds it to the non-essential consumer list, unless it is
explicitly configured as essential or excluded.

Energy preferences are refreshed approximately every five
minutes while the card is active.

### Explicit automatic mode

The following configuration is equivalent:

```yaml
consumers:
  non_essential: auto

  essential:
    - sensor.office_computer_power
    - sensor.office_air_conditioning_power
```

### Consumer customization

By default, consumer names are retrieved from the Energy
dashboard when available, otherwise from the corresponding
Home Assistant entity.

Icons are retrieved from the power entity attributes when
available.

Use `overrides` to customize automatically discovered devices
without maintaining a separate consumer list.

```yaml
consumers:
  essential:
    - sensor.office_computer_power

  overrides:
    sensor.office_computer_power:
      name: Office computer
      icon: mdi:desktop-tower-monitor

    sensor.ev_charger_power:
      name: Electric vehicle
      icon: mdi:car-electric

    sensor.heating_power:
      name: Heating
      icon: mdi:heat-pump

    sensor.server_power:
      name: Home server
      icon: mdi:server
      color: "#6cc5b0"
```

Available override properties:

| Property | Description |
|----------|-------------|
| `name` | Custom display name |
| `icon` | Material Design icon |
| `color` | Custom CSS color |

Overrides do not add new consumers and do not change
their essential or non-essential classification.

### Excluding consumers

Some Energy dashboard devices may not be relevant to the
power flow card.

Use `exclude` to hide them:

```yaml
consumers:
  essential:
    - sensor.office_computer_power

  exclude:
    - sensor.temporary_meter_power
    - sensor.test_device_power
```

Excluded consumers are not included in the identified
consumption total.

Their consumption may therefore appear as unidentified
consumption or remain included in a displayed parent meter.

### Manual consumer configuration

Manual configuration remains supported for backward
compatibility.

```yaml
consumers:
  essential:
    - entity: sensor.office_computer_power
      name: Office computer
      icon: mdi:desktop-tower-monitor

    - entity: sensor.office_air_conditioning_power
      name: Air conditioning
      icon: mdi:air-conditioner

  non_essential:
    - entity: sensor.ev_charger_power
      name: Electric vehicle
      icon: mdi:car-electric

    - entity: sensor.heating_power
      name: Heating
      icon: mdi:heat-pump

    - entity: sensor.server_power
      name: Home server
      icon: mdi:server
      color: "#6cc5b0"
```

Both string and object declarations are supported.

```yaml
consumers:
  essential:
    - sensor.office_computer_power

    - entity: sensor.office_air_conditioning_power
      name: Air conditioning
      icon: mdi:air-conditioner
```

When `non_essential` is explicitly defined as a list,
automatic non-essential consumer discovery is disabled.

To disable non-essential consumer discovery entirely:

```yaml
consumers:
  non_essential: []
```

### Consumer configuration reference

| Option | Description |
|--------|-------------|
| `essential` | List of consumers connected to LOAD |
| `non_essential` | `auto` or an explicit consumer list |
| `exclude` | List of excluded power entities |
| `overrides` | Custom names, icons and colors |

## Consumer details

Click on the essential or non-essential household section
to open the corresponding consumer dialog.

The dialog displays:

- Total household consumption.
- Identified consumption.
- Percentage of identified consumption.
- Multicolored consumption coverage bar.
- Individual consumers sorted by instantaneous power.
- Individual consumption percentages.
- Unidentified consumption.
- Measurement and configuration warnings.

Click on an individual consumer to open its native
Home Assistant entity details.

Use the inactive consumer filter to hide devices consuming
1 W or less.

Filtering only affects the displayed list, not the
consumption calculations.

## Native Energy dashboard colors

Consumer colors follow the same ordering as the native
Home Assistant Energy Sankey diagram.

Colors are assigned using the original device order in
the Energy preferences, before filtering, sorting or
separating essential and non-essential consumers.

The card uses the native Home Assistant CSS color palette
when available.

This ensures that a device retains its color when its
instantaneous consumption changes.

Changing the device order in the Energy dashboard may
change its assigned color.

### Color priority

1. Color defined in consumer overrides.
2. Color defined in a manual consumer declaration.
3. Home Assistant graph color variable.
4. Home Assistant native categorical color variable.
5. Built-in fallback palette.

The built-in fallback palette contains 30 colors.

### Consumption coverage

The global coverage bar displays the contribution of
each identified consumer to the total household consumption.

Each segment uses the corresponding consumer color.

Unidentified consumption is displayed in gray (`#6f6f6f`).

If individual measurements exceed the calculated household
consumption, a warning is displayed and the coverage bar
is normalized to prevent visual overflow.

## Nested energy meters

Home Assistant supports individual devices whose energy
consumption is already included in another energy meter.

The card uses the Energy dashboard `included_in_stat`
property to identify these relationships.

The objective is to prevent double counting when both a
parent meter and its child meters are displayed.

For example:

```mermaid
flowchart TD
    A["Parent meter: 2080 W"]
    A --> B["Washing machine: 2000 W"]
    A --> C["Remaining consumption: 80 W"]
```

The expected consumer breakdown is:

| Consumer | Power |
|----------|------:|
| Parent meter, excluding child | 80 W |
| Washing machine | 2000 W |
| Total identified consumption | 2080 W |

The child meter's power is subtracted from the parent
meter's raw power.

Multiple hierarchy levels are supported.

Hovering over a parent consumer displays its raw power
and its remaining power after subtracting child meters.

If a child meter is unavailable, the parent residual
cannot be reliably calculated.

Nested meters should belong to the same electrical group.
A warning is displayed when parent and child meters are
assigned to different groups.

## Electrical calculations

### Sign conventions

The expected sign conventions are:

| Measurement | Positive | Negative |
|-------------|----------|----------|
| External grid power | Import | Export |
| Inverter GRID port power | Import into inverter | Export from inverter |
| Battery power | Discharge | Charge |

Your integration must provide measurements using these
conventions.

### Essential and non-essential loads

The card distinguishes between the power measured at
the public grid connection and the power measured at
the inverter GRID port.

The calculation is based on:

```text
Non-essential load = External grid power - Inverter GRID port power

Essential load = Inverter power + Inverter GRID port power

Total household load = External grid power + Inverter power
```

These formulas depend on the meaning and sign conventions
of the configured sensors.

Do not use the external CT power sensor as a replacement
for the physical inverter GRID port power sensor.

The card may hide calculated GRID consumption when the
required measurements are unavailable or the inverter
reports a W04 condition.

### Unidentified consumption

Unidentified consumption represents the difference between
the calculated household consumption and the consumption
measured by individual devices.

It can include:

- Devices without individual power meters.
- Standby consumption.
- Electrical losses.
- Meter accuracy differences.
- Measurements updated at different times.
- Excluded consumers.

The card does not artificially compensate for these
differences.

## Battery

The battery capacity is expressed in kWh.

For example, a 16-cell LiFePO4 battery with a capacity
of 334 Ah has a nominal energy capacity of:

```text
16 x 3.2 V x 334 Ah = 17.1008 kWh
```

Configuration:

```yaml
battery_capacity_kwh: 17.1008
```

The configured capacity is used for battery energy
visualization and estimation.

It does not change any inverter or BMS settings.

### Battery autonomy estimates

The battery section displays an instantaneous discharge-time estimate alongside
time-weighted rolling estimates over the previous 10, 30 and 60 minutes.

The averages use the battery power history provided by Home Assistant Recorder
(positive power means discharge, negative power means charge). They use the
configured battery capacity, current SOC and minimum SOC target to calculate
the estimated time remaining. Net charging or incomplete historical data
produces a dash instead of a discharge estimate.

Optional settings (all defaults shown):

```yaml
battery_autonomy:
  show_instant: true
  periods:
    - 10
    - 30
    - 60
  refresh_interval: 60
  show_average_power: false
```

The history refresh interval is in seconds, with a minimum of 15 seconds.
Set `show_average_power: true` to show the average battery power beside
each duration. Historical power is also shown in a tooltip.

Recorder must retain the configured `battery_power` sensor; no extra
sensors or helpers are required.

## Refresh behavior

The power data refresh interval is configurable:

```yaml
refresh_interval: 1
```

The interval is expressed in seconds.

The minimum supported interval is one second.
The default interval is five seconds.

Energy preferences are cached independently of the power
data refresh interval.

The card uses incremental DOM updates to preserve:

- SVG elements.
- Running animations.
- Consumer dialog state.
- Scroll position.
- Interactive elements.

This avoids rebuilding the entire card whenever Home
Assistant publishes a new sensor state.

If Energy preferences cannot be refreshed, the card
retains the last successfully retrieved configuration.

## Compatibility

The card is designed for Home Assistant installations
using DEYE hybrid inverters with suitable power and
energy sensors.

It was originally developed for a single-phase DEYE
hybrid inverter with:

- An external grid power meter.
- A physical inverter GRID port power sensor.
- Essential loads connected to LOAD.
- Non-essential household loads.
- AC-coupled solar production connected to GEN.
- A low-voltage battery with a JK BMS.

The card is not tied to a specific DEYE integration.

Any integration providing compatible sensors and sign
conventions can potentially be used.

Compatibility with other inverter models, electrical
topologies and three-phase installations has not been
fully validated.

## Measurement stability

Independent power sensors may update at different times,
causing temporary inconsistencies in calculated consumption.

The card provides three optional configuration parameters:

```yaml
measurement_tolerance: 30
measurement_tolerance_percent: 5
measurement_grace_period: 15
```

| Option | Default | Description |
|--------|---------|-------------|
| `measurement_tolerance` | 30 | Absolute tolerance in watts |
| `measurement_tolerance_percent` | 5 | Relative tolerance in percent |
| `measurement_grace_period` | 15 | Grace period in seconds |

For unidentified consumption, the effective tolerance is
the maximum of the absolute and relative tolerances.

Small negative residuals within this tolerance are
displayed as zero.

During larger temporary inconsistencies, the last valid
measurement is retained for the configured grace period.

Temporarily retained values are prefixed with `~`.

Persistent inconsistencies exceeding the tolerance are
reported as warnings.

Unavailable sensors are not covered by the grace period.

Diagnostic warnings provide additional information about
affected consumers, including their entity IDs and
measurement issues.

These settings affect visualization only and do not
modify the underlying Home Assistant sensor values.

## Troubleshooting

### No automatically discovered consumers

Check that:

- Individual devices are configured in the Energy dashboard.
- Each device has an instantaneous power sensor.
- `non_essential` is not explicitly configured as an empty list.
- The frontend can access the Energy preferences API.

### Incorrect consumer colors

Check that:

- The device is configured in the Energy dashboard.
- No custom color override is configured.
- The Home Assistant theme exposes the native color palette.

The fallback palette is used when native CSS variables
are unavailable.

### Incorrect household consumption

Verify:

- External grid power sensor.
- Physical inverter GRID port power sensor.
- Inverter output power sensor.
- Sensor units and sign conventions.
- Essential consumer configuration.

### Identified consumption exceeds total consumption

Possible causes include:

- Duplicate meters.
- Incorrect nested meter configuration.
- Incorrect essential consumer classification.
- Measurements updated at different times.
- Incorrect sensor sign conventions.

Check the warnings displayed in the consumer dialog.

### Changes are not visible after an update

Reload the Home Assistant frontend.

For manual installations, update the resource version:

```text
/local/deye-power-flow-card.js?v=1.6.6
```

A hard browser refresh may also be necessary.

## Changelog

### v1.7.0

- Instantaneous and rolling 10, 30 and 60-minute battery autonomy estimates.
- Time-weighted battery power history, including charge and discharge.
- Configurable averaging periods, refresh interval and power display.
- Battery history obtained directly from Home Assistant Recorder.
- Graceful handling of missing history and net charging.

### v1.6.6

- Improved measurement stability for GRID and LOAD.
- Configurable absolute and relative measurement tolerances.
- Configurable grace period for transient inconsistencies.
- Last valid measurement temporarily retained with a ~ prefix.
- Detailed diagnostics for unavailable consumers.
- Detection of inconsistent nested meter measurements.
- Diagnostic tooltips and expandable details on mobile.
- Immediate invalidation when a sensor becomes unavailable.


### v1.6.5

- Dynamic top two consumers below each household panel.
- Real-time ranking by instantaneous power.
- Native consumer icons, names and colors.
- Direct access to consumer entity details.
- Inactive consumers automatically hidden.
- Nested meter calculations preserved.


### v1.6.4

- Dynamic battery color based on state of charge.
- Support for native Home Assistant battery color variables.
- Theme-aware battery icon, fill, SOC text and panel border.
- Neutral gray color when battery SOC is unavailable.
- Preserved battery power flow and inverter status colors.


### v1.6.3

- Redesigned electricity pylon icon.
- Reduced house icon size for improved spacing.
- Improved visual balance of household panels.


### v1.6.2

- Sort consumption coverage segments by descending power.
- Keep unidentified consumption at the right end of the bar.
- Preserve native consumer colors and incremental DOM rendering.


### v1.6.0

- Automatic Energy dashboard consumer discovery.
- Automatic essential/non-essential consumer separation.
- Native Energy Sankey consumer colors.
- Multicolored consumption coverage bar.
- Individual consumer colors and icons.
- Nested meter hierarchy handling.
- Consumer overrides and exclusions.
- Cached Energy preferences.
- Simplified YAML configuration.
- Backward compatibility with manual consumer lists.

### v1.5.0

- Incremental DOM rendering.
- Stable SVG animations.
- Reduced visual flickering.
- Improved consumer dialog refresh behavior.

### v1.4.x

- Interactive consumer dialogs.
- Individual consumer power breakdown.
- Consumption coverage indicators.
- Inactive consumer filtering.
- Configurable refresh interval.

## Project status

This project is actively developed and tested on a real
Home Assistant installation.

The card is a visualization tool only.

It does not control the inverter, battery, BMS or any
connected electrical equipment.

Nested meter handling is implemented, but validation
under significant real-world load is still ongoing.

## Contributing

Issues, suggestions and pull requests are welcome.

When reporting an issue, please include:

- Home Assistant version.
- Card version.
- Inverter model.
- Integration used.
- Relevant card configuration.
- Sensor values and units.
- Screenshots or browser console errors, if applicable.

## Author

Developed by [florianroulet](https://github.com/florianroulet).

