# Experimental I2C device address editor

The Sensors tab contains a collapsed, capability-driven I2C address editor.
It is an intermediate implementation of the configurable-address project,
not full P0 coverage. The matching experimental firmware currently enables
this protocol only for MATEKH743HD with internal config flash and USB VCP.

## Supported behavior

- Native MSPv2 commands `0x2250` / `0x2251`, explicit capabilities and schema.
- Compiled logical catalog, distinct from physical discovery; DEFAULT,
  configured/resolved/actual addresses and per-row read-only reasons.
- Draft editing, explicit confirmation, complete-candidate commit, verified
  persistence and reboot. No live application, scan or automatic EEPROM write
  on input changes.
- Connection-scoped owner/nonce, bounded chunks, generation checks, transaction
  receipts, expiration and fail-closed handling of uncertain outcomes.
- Immediate pre-write status check; firmware repeats all safety checks.
- Explicit minimal recovery view reached before normal connection setup when
  firmware reports a quarantined address registry.
- Russian/English strings and existing Configurator button styling.

Only BMP280 endpoint `0x0102`, instance 0, I2C2 is writable in this iteration,
with BMP280 explicitly selected and multi-baro disabled. All other entries,
including INA and Multi-MAG, are read-only in this editor; their existing
settings remain separate canonical owners. Unknown future IDs are read-only.
An address override changes the firmware's destination, not the physical device
or a smart hub's translation configuration.

Input accepts `DEFAULT` or unshifted 7-bit HEX `0x08..0x77`. The firmware applies
additional reservation rules, including reserved onboard destinations I2C2
`0x76`/`0x77` for non-DEFAULT overrides. The editor must not replace a firmware
rejection with a successful message. A catalog row is not a detected sensor;
uninstrumented actual addresses remain unknown.

A valid old EEPROM without the new PG means DEFAULT. An invalid known registry
or global EEPROM image enters recovery; even all-erased flash requires explicit
recovery. Recovery clears the registry only after user confirmation, verified
save and reboot. Ordinary save/reset cannot silently clear quarantine.

## Implementation and tests

`js/i2cDeviceProtocol.js` implements strict wire parsing and endpoint labels;
`js/i2cDeviceClient.js` owns transaction state and connection safety;
`js/i2cDevices.js` owns the editor/recovery views. Existing MSP retry handling
excludes these transaction commands to avoid automatic uncertain-outcome replay.

Run the standard Node tests, including browser fixtures:

```sh
node --test tests/*.test.mjs tests/transpiler/*.test.mjs
node tests/transpiler/run_all_tests.cjs
```

The firmware repository also provides a host JS-to-C interoperability test
which loads this real client and talks to the real C handler through a typed
stdio test seam. It does not exercise USB transport framing or target flash.

Production App/firmware builds, physical sensor tests, hardware recovery and
final independent code/safety review remain separate work. Existing successful
builds or previous feature tests are not evidence for this implementation.

## Editor presentation

The address panel uses the standard grey INAV group header and a five-column
striped table: device, bus, editable/configured address, active address and
state. Stable ID, default/probe addresses, override and resolved candidate stay
available under each device's Details disclosure. Editable fields have visible
borders and focus/error states; read-only values use the standard grey field
appearance. The table scrolls within the group, while the action buttons remain
below it. Width checks cover580/860/1320 px alongside the existing draft, ARM,
conflict retry and reboot outcome browser checks. Both English and Russian
labels are localized; this presentation change does not alter MSP or firmware.


### Detected devices and the supported catalog (2026-12-04)

The primary list shows successful native-driver detections with the actual physical I2C bus
and address. The supported address-configuration catalog is hidden until the user presses
"Supported devices"; neither viewing nor hiding it sends writes. Detection evidence never
grants address-override capability. The existing approved-driver restriction remains intact.

The optional CAPS feature bit 4 (0x10) enables read-only operation 5 (DETECTED), using
CATALOG's bounded H40 + 24-byte records, at most five per page. Its key instance is the
physical address, and its bus is the actual bus, independent of the catalog template.
Records have caps=12 (read-only + actual-known), state=1, reason=0, no defaults/override,
and resolved=actual=instance. Results are sorted and deduplicated by model/address/bus.
The table holds at most 64 records; overflow is an explicit capacity error, not silent truncation.
There are no new probes, scheduler tasks or flash writes. Supported drivers report only after
their existing detection succeeds; an allocated bus context or an arbitrary bus ACK is not
itself a detection. Driver evidence retains the identity guarantees of each existing driver.
Detection at startup is not a live health check. Disabled drivers and unknown device models
are not scanned. In recovery, drivers have not run and DETECTED intentionally returns empty.

New Configurator falls back to actual-known catalog rows with an explicit partial-coverage
notice when firmware lacks this feature. Existing firmware and Configurator binaries need
rebuilding to include these changes; no hardware validation is implied by host tests.


### SPL06 and multiple QMC5883/LIS3MDL address routes

SPL06 supports a destination override when selected explicitly or in multi-baro.
With multi-MAG enabled, logical slots at native 0x0d (QMC5883) and 0x1c/0x1e
(LIS3MDL) support independent destination overrides on each configured bus.
These slots use endpoint 0x02f0 and retain their original slot number when moved.
An overridden slot pins its model and does not fall back to another driver or its
DEFAULT destination on failure. Device ID/calibration remains bound to actual
bus/address/model; changing an address requires recalibration. Other compass
calibrations remain untouched. Single-compass mode retains its existing read-only
restriction; enable multi-MAG for individually calibrated compass routes.

The detected row links to the corresponding editable catalog entry. Conflict
validation, immutable boot routes, explicit verified Save/reboot and reserved
onboard destinations remain enforced. This does not reprogram the physical
sensor address; the sensor/hub must already answer at the chosen address.


### Dedicated I2C addresses tab

The sidebar entry I2C addresses is directly before DroneCAN. Sensors no longer
mounts the editor or owns its polling cleanup. The tab guards asynchronous HTML
loading with a lifecycle epoch, and removes editor polling on exit. The supported
catalog is internal metadata only: visible rows are detected devices plus saved
manual address overrides. A missing manually configured device is retained with
an explicit not-detected notice, so DEFAULT remains available for correction.
The complete candidate retains invisible overrides when editing other devices.


### Local conflict validation

Configurator checks each draft before save and marks conflicting input fields.
It compares explicit pending routes, effective destinations of detected/manual
entries and reserved onboard I2C2 0x76/0x77. Equal addresses on different buses
are permitted; own current destination is excluded. Unused catalog rows do not
count as detected hardware. The client repeats validation before opening a write
session. Firmware remains authoritative for full active-driver reservations.
A confirmed firmware conflict is shown as a conflict, not uncertain transport.


### Reconnect initial read recovery

Failed read-only initialization can be refreshed on the same physical connection.
The editor retries the initial snapshot up to three times on its 1.5-second timer,
without changing tabs and only while no draft edits exist. Explicit Refresh is
also available. Any native WRITE attempt permanently disables this reset path
for the client instance, including unknown write outcomes; a new connection is
required. This never retries COMMIT/PERSIST or discards a user-edited draft.
