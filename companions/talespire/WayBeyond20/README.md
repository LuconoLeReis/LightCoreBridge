## Companion 1.1.6: open TaleSpire yourself

Update both the companion and the local helper for browser roll delivery. Keep your installed local-config.js pairing key.

## Companion 1.1.5: decimal Initiative

Initiative totals with decimal tiebreakers are posted exactly in board chat, or GM chat for a private roll. Integer results keep their native dice display. No second roll is made and no bonus is removed. Update the companion files while preserving your installed local-config.js pairing key.

# LightCore Bridge for TaleSpire

This small official-API Symbiote receives LightCore's already-resolved results.
It shows the completed roll and uses a LightCore loopback helper on your computer. Open TaleSpire and a board before sending there. The browser never opens the game while rolling.
Supported die faces and modifiers are included in the native result breakdown,
not just the final total. LightCore remains the authority for all calculations.
This is result presentation, not a new physics roll in the TaleSpire tray.

1. In TaleSpire, enable Symbiotes and use **Open Symbiotes Directory**.
2. Copy this **WayBeyond20** folder into that directory, with manifest.json
   directly inside it. Open **LightCore Bridge** in the Symbiotes panel.
3. Load a test board. Click **Copy connection** in the Symbiote.
4. In the browser extension's settings, paste into **TaleSpire connection**
   and select **Automatic** under the roll destination to reach all available VTTs. Refresh the DDB tab.
5. Start the matching local helper and open the companion. Roll from the usual LightCore control.

Each player who sends rolls installs the Symbiote on their own TaleSpire client.
The GM does not need a server or access to players' computers. The test button
posts a clearly labeled fixed diagnostic value, not a random dice roll.

Public results use TaleSpire's native result UI, which identifies them as
Symbiote-supplied. Private rolls use GM-only chat because the result API has
no privacy option. Names, formulas and totals are plain text, not executable
code. Do not enter secrets in custom formulas. The connection prefix identifies
the receiver; it is not an authentication token. Any third-party Symbiote
can send its own results, and TaleSpire marks those results accordingly.

Board return (companion 1.1.0) adds read-only mini linking, native initiative
order, picked targets and 3D positions. It currently requires Node.js and the
separate local-bridge.cjs / Start-WB20-Return.ps1 helper. Start it with your
Chrome extension ID; the helper binds only 127.0.0.1:48874 and generates a local
pairing key. Reopen this companion afterward. On DDB select TaleSpire, click
Link mini and explicitly choose your own mini. Select Follow this board's turn
order here only when you want LightCore to follow it. Companion1.1.4 remembers
your explicit follow/pause choice separately for each campaign and board. An
unfamiliar board starts paused. The choice uses the official Symbiote native storage API. If saving fails, the
panel says preference not saved; following still works for the current session. The DDB status shows when following is paused. Picking and linking never
move minis or change initiative/HP. Distance is center-to-center straight-line
3D geometry, not pathfinding. Different sub-boards are not compared.

No native HP, movement, ownership or turn-order writes, and no physical
TaleSpire dice animation. The helper is an early local candidate, not yet a
standalone table-ready installer. Its generated local-config.js contains a
pairing key: do not share the installed folder; distribute the clean ZIP.
LightCore remains responsible for its existing follow-ups and resource accounting.
The companion's Recent handoffs panel shows received results. A roll expires if the open companion does not collect it promptly.

Official documentation: https://symbiote-docs.talespire.com/

Licensed under GPL-3.0-only; see the accompanying LICENSE file.
