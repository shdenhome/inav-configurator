# Firmware drag and drop

The Firmware Flasher accepts exactly one .hex file (case-insensitive) in its work
area. Its drop hint is temporary and uses the existing INAV accent colour. A drop
loads the image only. It never calls STM32/DFU transports. The normal Flash button
(and existing intentional Enter shortcut) remains the programming entry point.

Both the Local picker and dropped File objects use createFirmwareFileLoader and
the existing HEX worker. Online loading uses the same generation/parse gate.
Browser File.text() reads dropped files directly; no new filesystem IPC, paths,
preload exposure, Electron permissions or Node integration are needed.

A drop turns off flash-on-connect through its normal UI/store handler, cancels
its pending initialization timer and invalidates callbacks queued for an older
image. The timeout checks the generation, current auto setting and busy/lock
state again. Users can explicitly re-enable flash-on-connect afterwards. Existing
automatic workflows with deliberately loaded images remain available.

Read/parse operations disable flashing. Newer loads supersede earlier ones;
late network data, release metadata, parser results and closed-tab callbacks are
ignored. Local picker cancellation retains the previous valid image. Invalid or
unreadable replacements clear the flashable image. Corrupt HEX, empty EOF-only
images, directories and multi-file drops cannot enable flashing. The existing
worker validates framing and checksums for every record; unsupported nonzero
segment-address formats are rejected rather than programmed at an incorrect base.

GUI.connect_lock blocks new local/online/drop loads during erase/program/restore.
Cleanup removes drag listeners, clears the overlay, invalidates load generations,
cancels pending auto start and terminates parser workers. The worker timeout also
settles failure. File drops outside the flasher are prevented from navigating the
window while this tab is open, but do not start a load. Other tabs keep their own
handlers after cleanup.

Tests execute the actual loader and HEX worker plus the real flasher initialization
in headless Chrome, mocking only external IO/transports. They cover drop/picker
success and failures, case/BOM/CRLF, cancelled selection, multiple files, nested
hover, locks, stale reads/parses/downloads/auto timers, cleanup and explicit Flash.
No controller is programmed by tests. Native Finder/Explorer/Linux file-manager
interaction and physical USB flashing still require manual acceptance on each OS.
